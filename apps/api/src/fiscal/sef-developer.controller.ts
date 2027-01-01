import { Body, ConflictException, Controller, Delete, Get, Header, HttpCode, Post, Put, Req } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AuthedRequest } from '../auth/auth.guard';
import { ZodPipe } from '../common/zod.pipe';
import { DbService, type Tx } from '../db/db.service';
import { sefDeveloperProfiles as profiles } from '../db/schema';
import { decryptKey, encryptKey } from './atk-protocol';
import { preflight, profileSchema, type DeveloperProfile } from './sef-preflight';
import { AtkClient } from './atk-client';
import { FiscalKeyStore } from './key-store';
import { evidenceSchema } from './sef-center';
import { receiptCopy, offlineDevice, type Outage, type Recovery, closeTestDay, recordEvidence, checkNotSending, performStep, retestView, type Retests } from './sef-retest';

const version = z.strictObject({ revision: z.uuid() });
const receiptRequest=version.extend({coupon:z.string().regex(/^\d{1,20}$/)});
const send = version.extend({
  step: z.enum(['register', 'cash', 'return', 'card', 'cancel', 'mixed', 'partial']),
  confirmTest: z.literal(true),
});
const offline=version.extend({clientId:z.uuid(),soldAt:z.iso.datetime(),
  batch:z.strictObject({id:z.uuid(),position:z.number().int().min(1).max(10)}).optional()});
const recovery=version.extend({
  id:z.uuid(),target:z.enum(['test','practice']),
  rows:z.array(z.strictObject({clientId:z.uuid(),soldAt:z.iso.datetime(),position:z.number().int().min(1).max(10)})).min(1).max(10),
  confirmArchive:z.literal(true).optional(),
});
const reconnect=z.union([
  offline.extend({target:z.literal('practice')}),
  offline.extend({target:z.literal('test'),confirmTest:z.literal(true)}),
]);
const evidence=z.union([
  version.extend({started:z.iso.datetime(),input:evidenceSchema}),
  version.extend({closeDay:z.iso.date(),confirmClose:z.literal(true)}),
]);
const update = profileSchema.extend({
  revision: z.uuid().nullable(),
  personalNumber: profileSchema.shape.personalNumber.optional(),
  fiscalizationNo: profileSchema.shape.fiscalizationNo.optional(),
  applicationId: profileSchema.shape.applicationId.optional(),
});
const changed = () => new ConflictException('Profili ka ndryshuar. Rifresko faqen para se të vazhdosh.');

function summary(p: DeveloperProfile, revision: string) {
  const { personalNumber, fiscalizationNo, applicationId, ...rest } = p;
  const mask = (s: string) => '••••' + (s.length > 4 ? s.slice(-4) : '');
  return { ...rest, revision, personalHint: mask(personalNumber), fiscalHint: mask(fiscalizationNo), appHint: mask(applicationId) };
}

async function read(tx: Tx, userId: string) {
  const [row] = await tx.select().from(profiles).where(eq(profiles.userId, userId));
  if (!row) return null;
  const data = JSON.parse(decryptKey(row.profileEnc));
  if (data.userId !== userId) throw changed();
  return { revision: row.revision, profile: profileSchema.parse(data.profile), devices: (data.devices ?? []) as Retests };
}

// AuthGuard sets req.userId. No business or applicant ID can be supplied as a scope.
@Controller('sef/developer')
export class SefDeveloperController {
  constructor(private readonly dbs: DbService, private readonly atk: AtkClient, private readonly store: FiscalKeyStore) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  get(@Req() { userId }: AuthedRequest) {
    return this.dbs.asUser(userId, async tx => {
      const row = await read(tx, userId);
      return { profile: row ? { ...summary(row.profile, row.revision), retest: retestView(userId, row.profile, row.devices) } : null };
    });
  }

  @Put()
  @Header('Cache-Control', 'private, no-store')
  save(@Req() { userId }: AuthedRequest, @Body(new ZodPipe(update)) body: z.infer<typeof update>) {
    return this.dbs.asUser(userId, async tx => {
      const { revision, ...input } = body;
      const old = await read(tx, userId);
      if ((old?.revision ?? null) !== revision) throw changed();
      const profile = new ZodPipe(profileSchema).transform({ ...old?.profile, ...input });
      const devices = old?.devices ?? [];
      checkNotSending(devices);
      const values = { revision: randomUUID(), profileEnc: encryptKey(JSON.stringify({ userId, profile, devices })) };
      const rows = revision
        ? await tx.update(profiles).set(values).where(and(eq(profiles.userId, userId), eq(profiles.revision, revision))).returning({ id: profiles.userId })
        : await tx.insert(profiles).values({ userId, ...values }).onConflictDoNothing().returning({ id: profiles.userId });
      if (!rows.length) throw changed();
      return { ...summary(profile, values.revision), retest: retestView(userId, profile, devices) };
    });
  }

  @Post('preflight')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async check(@Req() { userId }: AuthedRequest, @Body(new ZodPipe(version)) body: z.infer<typeof version>) {
    const row = await this.dbs.asUser(userId, tx => read(tx, userId));
    if (!row || row.revision !== body.revision) throw changed();
    return preflight(row.profile);
  }

  @Post('receipt')
  @HttpCode(200)
  @Header('Cache-Control','private, no-store')
  async receipt(@Req() {userId}:AuthedRequest,@Body(new ZodPipe(receiptRequest)) body:z.infer<typeof receiptRequest>){
    const row=await this.dbs.asUser(userId,tx=>read(tx,userId));
    if(!row||row.revision!==body.revision)throw changed();
    return receiptCopy(userId,row.profile,row.devices,body.coupon);
  }

  @Get('offline')
  @Header('Cache-Control','private, no-store')
  async readiness(@Req() {userId}:AuthedRequest){
    const row=await this.dbs.asUser(userId,tx=>read(tx,userId));
    if(!row)throw changed();
    const {device,env,closed,canSend}=offlineDevice(userId,row.profile,row.devices);
    return {revision:row.revision,branch:row.profile.branchId,pos:row.profile.posId,env,closed,canSend,
      archives:device.archives??[],history:device.reconnects?.slice(-10).reverse()??[]};
  }

  // Read-only reconciliation unless explicitly confirmed. No fiscal client, signing or numbering.
  @Post('offline/recovery')
  @HttpCode(200)
  @Header('Cache-Control','private, no-store')
  async recover(@Req() {userId}:AuthedRequest,@Body(new ZodPipe(recovery)) body:z.infer<typeof recovery>){
    return this.dbs.asUser(userId,async tx=>{
      const row=await read(tx,userId);
      if(!row)throw changed();
      const {devices,profile}=row;
      const {device}=offlineDevice(userId,profile,devices);
      const {id,revision,target,rows}=body;
      const saved=device.archives?.find(a=>a.id===id);
      if(saved){
        // The response may have been lost after commit. Only replay the exact snapshot.
        if(saved.revision!==revision||saved.target!==target||JSON.stringify(saved.rows)!==JSON.stringify(rows))throw changed();
        return saved;
      }
      checkNotSending(devices);
      if(device.last?.status==='pending'||device.last?.status==='unknown')
        throw new ConflictException('Rezultat i paqartë. Verifiko portalin para rikuperimit.');
      const confirmed=(device.reconnects??[]).filter(a=>a.batch?.id===id);
      const cursor=device.batchCursor;
      if(confirmed.length ? cursor?.initial!==revision||cursor.current!==row.revision : revision!==row.revision)throw changed();
      const now=Date.now();
      const start=rows[0].position;
      if(start>confirmed.length+1||new Set(rows.map(r=>r.clientId)).size!==rows.length)throw changed();
      const used=new Set(device.archives?.flatMap(a=>a.rows.map(r=>r.clientId)));
      for(const [index,r] of rows.entries()){
        const prev=rows[index-1]??confirmed[start-2];
        if(r.position!==start+index||(r.position===1)!==(id===r.clientId)||used.has(r.clientId)||
          (prev&&Date.parse(prev.soldAt)>Date.parse(r.soldAt)))throw changed();
        const ack=device.reconnects?.find(a=>a.clientId===r.clientId);
        if(ack!==confirmed[r.position-1]||(ack&&(ack.target!==target||ack.soldAt!==r.soldAt)))throw changed();
        if(!ack&&now-Date.parse(r.soldAt)<=86400000)
          throw new ConflictException('Jo të gjitha shitjet pa konfirmim kanë kaluar 24 orë. Radha mbetet në pajisje.');
      }
      if(confirmed.some((a,i)=>a.target!==target||a.batch?.position!==i+1||
        (target==='test'&&(!a.coupon||!a.transaction))))throw changed();
      const report:Recovery={id,revision,target,rows,confirmed,branch:profile.branchId,pos:profile.posId,checkedAt:new Date(now).toISOString()};
      if(!body.confirmArchive)return report;
      report.archivedAt=report.checkedAt;
      (device.archives??=[]).push(report);
      const profileEnc=encryptKey(JSON.stringify({userId,profile,devices}));
      const updated=await tx.update(profiles).set({revision:randomUUID(),profileEnc})
        .where(and(eq(profiles.userId,userId),eq(profiles.revision,row.revision))).returning({id:profiles.userId});
      if(!updated.length)throw changed();
      return report;
    });
  }

  @Post('offline')
  @HttpCode(200)
  @Header('Cache-Control','private, no-store')
  async reconnect(@Req() {userId}:AuthedRequest,@Body(new ZodPipe(reconnect)) body:z.infer<typeof reconnect>){
    return this.submit(userId,body.revision,'cash',{clientId:body.clientId,target:body.target,soldAt:body.soldAt,batch:body.batch});
  }

  @Post('retest')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async retest(@Req() { userId }: AuthedRequest, @Body(new ZodPipe(send)) body: z.infer<typeof send>) {
    return this.submit(userId,body.revision,body.step);
  }

  private async submit(userId:string,expected:string,step:z.infer<typeof send>['step'],outage?:Outage){
    const row = await this.dbs.asUser(userId, tx => read(tx, userId));
    if (!row) throw changed();
    const { profile, devices } = row;
    const scoped=outage?offlineDevice(userId,profile,devices):undefined;
    if(outage&&scoped){
      const prior=scoped.device.reconnects?.find(r=>r.clientId===outage.clientId);
      if(prior){
        if(prior.soldAt!==outage.soldAt||prior.target!==outage.target||
          prior.batch?.id!==outage.batch?.id||prior.batch?.position!==outage.batch?.position)throw changed();
        // Report only verified replays. A network retry alone is not proof of deduplication.
        return {...prior,replayed:true};
      }
      if(scoped.device.archives?.some(a=>a.id===outage.batch?.id||a.rows.some(r=>r.clientId===outage.clientId)))
        throw new ConflictException('Prova është arkivuar. Nuk ridërgohet.');
      const batch=outage.batch;
      if(batch?.position===1 && batch.id!==outage.clientId)throw changed();
      if(batch && batch.position>1){
        const last=scoped.device.reconnects?.at(-1);
        const cursor=scoped.device.batchCursor;
        // Only our preceding acknowledgement may advance the prepared revision.
        if(!cursor||cursor.initial!==expected||cursor.current!==row.revision||
          last?.batch?.id!==batch.id||last.batch.position+1!==batch.position||
          last.target!==outage.target||Date.parse(last.soldAt)>Date.parse(outage.soldAt))throw changed();
      }
      const age=Date.now()-Date.parse(outage.soldAt);
      if(age< -60000||age>86400000)throw new ConflictException('Kontrollo orën. Prova pranohet brenda 24 orëve.');
    }
    if((outage?.batch?.position??1)===1 && row.revision!==expected)throw changed();
    let revision = row.revision;
    const checkpoint = async () => {
      const updated = randomUUID();
      if(scoped && outage?.batch && scoped.device.reconnects?.at(-1)?.clientId===outage.clientId)
        scoped.device.batchCursor={initial:expected,current:updated};
      const profileEnc = encryptKey(JSON.stringify({ userId, profile, devices }));
      const saved = await this.dbs.asUser(userId, tx => tx.update(profiles)
        .set({ revision: updated, profileEnc })
        .where(and(eq(profiles.userId, userId), eq(profiles.revision, revision)))
        .returning({ id: profiles.userId }));
      if (!saved.length) throw changed();
      revision = updated;
    };
    const reserveCoupon = async () => {
      const result = await this.dbs.asUser(userId, tx => tx.execute<{ id: string }>(
        sql`select nextval('public.sef_test_coupon_id')::text as id`));
      return BigInt(result.rows[0].id);
    };
    if(outage?.target==='practice'&&scoped){
      checkNotSending(devices);
      const result={...outage,synced:new Date().toISOString()};
      (scoped.device.reconnects??=[]).push(result);
      await checkpoint();
      return result;
    }
    await performStep(userId, profile, devices, step, checkpoint, reserveCoupon, this.atk.forPersonalTest(), this.store,outage);
    if(outage&&scoped){
      const result=scoped.device.reconnects?.find(r=>r.clientId===outage.clientId);
      if(!result)throw new ConflictException(scoped.device.last?.message??'Verifiko provën te SEF.');
      return result;
    }
    return { ...summary(profile, revision), retest: retestView(userId, profile, devices) };
  }

  @Post('evidence')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  evidence(@Req() {userId}:AuthedRequest,@Body(new ZodPipe(evidence)) body:z.infer<typeof evidence>){
    return this.dbs.asUser(userId,async tx=>{
      const row=await read(tx,userId);
      if(!row||row.revision!==body.revision)throw changed();
      const {profile,devices}=row;
      if('closeDay' in body)closeTestDay(userId,profile,devices,body.closeDay);
      else recordEvidence(userId,profile,devices,body.started,body.input);
      const revision=randomUUID();
      const profileEnc=encryptKey(JSON.stringify({userId,profile,devices}));
      const saved=await tx.update(profiles).set({revision,profileEnc})
        .where(and(eq(profiles.userId,userId),eq(profiles.revision,body.revision))).returning({id:profiles.userId});
      if(!saved.length)throw changed();
      return {...summary(profile,revision),retest:retestView(userId,profile,devices)};
    });
  }

  @Delete()
  @HttpCode(204)
  async remove(@Req() { userId }: AuthedRequest, @Body(new ZodPipe(version)) body: z.infer<typeof version>) {
    await this.dbs.asUser(userId, async tx => {
      const row = await read(tx, userId);
      if (row) checkNotSending(row.devices);
      const deleted = await tx.delete(profiles).where(and(eq(profiles.userId, userId), eq(profiles.revision, body.revision))).returning({ id: profiles.userId });
      if (!deleted.length) throw changed();
    });
  }
}
