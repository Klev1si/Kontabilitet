import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;
const kinds = (rows: { kind: string }[]) => rows.map((r) => r.kind);

describe('Ngjarjet e sigurisë (hyrje, dalje, fjalëkalim)', () => {
  const email = 'siguria@test.ks';
  const pw = 'fjalekalim-i-pare-123';
  const pw2 = 'fjalekalim-i-dyte-456';

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('regjistron regjistrimin, hyrjen e dështuar, hyrjen dhe daljen', async () => {
    const a = request.agent(app.getHttpServer());
    expect((await a.post('/auth/register').send({ firmName: 'Siguria', fullName: 'Përdoruesi', email, password: pw })).status).toBe(201);
    expect((await a.post('/auth/logout')).status).toBe(204);
    expect((await a.post('/auth/login').send({ email, password: 'gabim-gabim-gabim' })).status).toBe(401);
    expect((await a.post('/auth/login').send({ email: 'askush@test.ks', password: 'gabim-gabim-gabim' })).status).toBe(401);
    expect((await a.post('/auth/login').send({ email, password: pw })).status).toBe(200);
    const ev = await a.get('/auth/events');
    expect(kinds(ev.body)).toEqual(['login', 'login_failed', 'logout', 'register']);
  });

  it('ndryshimi i fjalëkalimit kërkon fjalëkalimin aktual dhe regjistrohet', async () => {
    const a = request.agent(app.getHttpServer());
    await a.post('/auth/login').send({ email, password: pw });
    expect((await a.post('/auth/password').send({ currentPassword: 'gabim-gabim-gabim', newPassword: pw2 })).status).toBe(400);
    expect((await a.post('/auth/password').send({ currentPassword: pw, newPassword: 'shkurt' })).status).toBe(400);
    expect((await a.post('/auth/password').send({ currentPassword: pw, newPassword: pw2 })).status).toBe(204);
    expect((await a.post('/auth/login').send({ email, password: pw })).status).toBe(401);
    expect((await a.post('/auth/login').send({ email, password: pw2 })).status).toBe(200);
    expect(kinds((await a.get('/auth/events')).body).slice(0, 3)).toEqual(['login', 'login_failed', 'password_changed']);
  });

  it('përdoruesi tjetër nuk i sheh ngjarjet e mia', async () => {
    const b = request.agent(app.getHttpServer());
    await b.post('/auth/register').send({ firmName: 'Tjetër', fullName: 'Tjetri', email: 'tjetri@test.ks', password: pw });
    const ev = await b.get('/auth/events');
    expect(ev.body.every((e: { email: string }) => e.email === 'tjetri@test.ks')).toBe(true);
  });

  it('ngjarjet nuk ndryshohen dhe nuk fshihen', async () => {
    const db = new Client({ connectionString: 'postgres://kontabilist:kontabilist@localhost:5432/kontabilist_test' });
    await db.connect();
    try {
      await expect(db.query(`update auth_events set kind = 'login' where email = $1`, [email])).rejects.toThrow(/nuk ndryshohen/);
      await expect(db.query(`delete from auth_events where email = $1`, [email])).rejects.toThrow(/nuk ndryshohen/);
    } finally {
      await db.end();
    }
  });
});
