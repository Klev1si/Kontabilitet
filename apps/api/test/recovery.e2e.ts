import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Mailer } from '../src/reminders/mailer';

describe('Rikuperimi i llogarisë', () => {
  let app: INestApplication;
  const email = 'recovery@example.test';
  const password = 'test-password-123';
  const agent = () => request.agent(app.getHttpServer());

  beforeAll(async () => {
    vi.stubEnv('SMTP_URL', 'json');
    vi.stubEnv('WEB_ORIGIN', 'https://kontabilitet.test');
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await app?.close();
  });

  it('ruan profilin, kufizon kërkesat dhe pranon lidhjen vetëm një herë', async () => {
    const send = vi.spyOn(Mailer.prototype, 'send').mockResolvedValue({ status: 'logged' });
    const current = agent();
    await current.post('/auth/register').send({ firmName: 'Zyra test', fullName: 'Emër Test', email, password }).expect(201);
    await agent().put('/auth/profile').send({ fullName: 'Emër i ri' }).expect(401);
    await current.put('/auth/profile').send({ fullName: 'Emër i ri', email: 'other@example.test' }).expect(400);
    await current.put('/auth/profile').send({ fullName: 'Emër i ri' }).expect(200);
    expect((await current.get('/auth/me')).body).toMatchObject({ fullName: 'Emër i ri', email });

    const forgot = (address: string) => agent().post('/auth/forgot-password').send({ email: address }).expect(202);
    const unknown = await forgot('missing@example.test');
    expect(send).not.toHaveBeenCalled();
    expect((await forgot(email)).body).toEqual(unknown.body);
    await forgot(email);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const link = new URL(send.mock.calls[0][0].text.split('\n')[0]);
    expect(link.origin).toBe('https://kontabilitet.test');
    expect(link.search).toBe('');
    const token = link.hash.slice(1);
    await agent().get('/auth/me').set('Authorization', 'Bearer ' + token).expect(401);
    const next = 'another-password-123';
    const reset = () => agent().post('/auth/reset-password').send({ token, password: next });
    const results = await Promise.all([reset(), reset()]);
    expect(results.map(r => r.status).sort()).toEqual([204, 400]);
    await reset().expect(400);
    await current.get('/auth/me').expect(401);
    await agent().post('/auth/login').send({ email, password }).expect(401);
    await agent().post('/auth/login').send({ email, password: next }).expect(200);
  });
});
