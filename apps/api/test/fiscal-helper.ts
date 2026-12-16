import type request from 'supertest';
import { expect } from 'vitest';

/** Regjistron pajisjen fiskale të biznesit te simuluesi i ATK-së (FISCAL_PROVIDER=mock). */
export async function onboardMockDevice(http: ReturnType<typeof request.agent>, businessId: string) {
  const d = await http.put(`/businesses/${businessId}/fiscal/device`).send({
    env: 'test', fiscalizationNo: 'FN-TEST-1', branchId: '1', posId: '1', applicationId: '1234', location: 'Prishtinë',
  });
  expect(d.status).toBe(200);
  const o = await http.post(`/businesses/${businessId}/fiscal/device/onboard`);
  expect(o.status).toBe(200);
  expect(o.body).toMatchObject({ hasKey: true, provider: 'mock' });
  expect(o.body.onboardedAt).toBeTruthy();
  return o.body;
}
