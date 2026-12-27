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
import { closeTestDay, recordEvidence, checkNotSending, performStep, retestView, type Retests } from './sef-retest';

const version = z.strictObject({ revision: z.uuid() });
const send = version.extend({
  step: z.enum(['register', 'cash', 'return', 'card', 'cancel', 'mixed', 'partial']),
  confirmTest: z.literal(true),
});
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

  @Post('retest')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async retest(@Req() { userId }: AuthedRequest, @Body(new ZodPipe(send)) body: z.infer<typeof send>) {
    const row = await this.dbs.asUser(userId, tx => read(tx, userId));
    if (!row || row.revision !== body.revision) throw changed();
    const { profile, devices } = row;
    let revision = row.revision;
    const checkpoint = async () => {
      const updated = randomUUID();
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
    await performStep(userId, profile, devices, body.step, checkpoint, reserveCoupon, this.atk.forPersonalTest(), this.store);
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
