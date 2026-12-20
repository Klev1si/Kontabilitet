import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AtkClient } from '../src/fiscal/atk-client';
import { DbService } from '../src/db/db.service';
import { sefDeveloperProfiles } from '../src/db/schema';

const path = '/sef/developer';
const data = {
  applicant: 'individual', fullName: 'Test Individual', email: 'sef1@test.ks',
  software: 'KM-Kontabiliteti', version: '1.0.0', personalNumber: '1234567890',
  applicationId: '313045805089', fiscalizationNo: '123456789012',
  branchId: 1, posId: 2, location: 'Prishtinë', previousTest: '2026-10-03',
};

describe('SEF · profili privat i zhvilluesit', () => {
  let app: INestApplication;
  let agent: ReturnType<typeof request.agent>;
  let other: typeof agent;
  let userId: string;
  let otherId: string;
  let revision: string;
  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    agent = request.agent(app.getHttpServer());
    other = request.agent(app.getHttpServer());
    const register = async (client: typeof agent, email: string) => {
      const res = await client.post('/auth/register').send({
        fullName: data.fullName, firmName: 'Zyra SEF', email, password: 'fjalekalim-i-gjate',
      }).expect(201);
      return res.body.userId;
    };
    userId = await register(agent, data.email);
    otherId = await register(other, 'sef2@test.ks');
  });
  afterAll(async () => { await app?.close(); });

  it('refuzon profilin e biznesit, mjedisin prodhues dhe ID të pasakta', async () => {
    await request(app.getHttpServer()).get(path).expect(401);
    for (const invalid of [{ personalNumber: '123456789' }, { environment: 'production' },
      { businessId: userId }, { applicationId: '9007199254740993' }, { applicant: 'business' }]) {
      await agent.put(path).send({ ...data, revision: null, ...invalid }).expect(400);
    }
    expect((await agent.get(path)).body.profile).toBeNull();
  });

  it('ruan profilin e enkriptuar dhe maskon identifikuesit', async () => {
    const res = await agent.put(path).send({ ...data, revision: null }).expect(200);
    revision = res.body.revision;
    expect(res.body).toMatchObject({ personalHint: '••••7890', appHint: '••••5089', previousTest: data.previousTest });
    const read = await agent.get(path).expect(200);
    expect(read.headers['cache-control']).toContain('no-store');
    const db = app.get(DbService);
    const [row] = await db.asUser(userId, tx => tx.select().from(sefDeveloperProfiles));
    for (const secret of [data.personalNumber, data.applicationId, data.fiscalizationNo]) {
      expect(row.profileEnc).not.toContain(secret);
      expect(res.text + read.text).not.toContain(secret);
    }
    expect(await db.asUser(otherId, tx => tx.select().from(sefDeveloperProfiles))).toEqual([]);
    expect((await other.get(path)).body.profile).toBeNull();
    await other.put(path).send({ ...data, revision }).expect(409);
    await other.delete(path).send({ revision }).expect(409);
    await other.post(path + '/preflight').send({ revision }).expect(409);
  });

  it('ruan vlerat e maskuara, pengon mbishkrimin dhe teston pa ATK ose biznes', async () => {
    const old = revision;
    const updated = await agent.put(path).send({ ...data, revision, version: '1.0.1',
      applicationId: undefined, fiscalizationNo: undefined, personalNumber: undefined }).expect(200);
    expect(updated.body.appHint).toBe('••••5089');
    revision = updated.body.revision;
    await agent.put(path).send({ ...data, revision: old }).expect(409);
    await agent.post(path + '/preflight').send({ revision: old }).expect(409);
    const atk = app.get(AtkClient);
    const spies = [vi.spyOn(atk, 'verify'), vi.spyOn(atk, 'signCsr'), vi.spyOn(atk, 'sendCoupon')];
    const r = await agent.post(path + '/preflight').send({ revision }).expect(200);
    expect(r.body).toEqual({ mode: 'local', csr: true, steps: [
      { type: 'sale', kind: 'cash', payload: true, signatures: true },
      { type: 'return', kind: 'cash', payload: true, signatures: true },
      { type: 'sale', kind: 'card', payload: true, signatures: true },
      { type: 'cancel', kind: 'card', payload: true, signatures: true },
    ] });
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    expect((await agent.get('/businesses')).body).toEqual([]);
    await agent.delete(path).send({ revision }).expect(204);
    expect((await agent.get(path)).body.profile).toBeNull();
  });
});
