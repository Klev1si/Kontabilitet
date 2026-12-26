import { afterEach, expect, it, vi } from 'vitest';
import { AtkClient } from './atk-client';

afterEach(()=>{
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([undefined,'false'])('blocks production before network access when ATK_ALLOW_PROD is %s',async flag=>{
  const network=vi.fn();
  vi.stubGlobal('fetch',network);
  vi.stubEnv('ATK_ALLOW_PROD',flag);
  vi.stubEnv('FISCAL_PROVIDER','atk');
  await expect(new AtkClient().sendCoupon('production','synthetic','synthetic')).rejects.toThrow('çaktivizuar');
  expect(network).not.toHaveBeenCalled();
});

it('keeps personal ATK Test sessions out of the production transport',async()=>{
  const network=vi.fn();
  vi.stubGlobal('fetch',network);
  vi.stubEnv('FISCAL_PROVIDER','sef-test');
  const client=new AtkClient();
  await expect(client.forPersonalTest().sendCoupon('production','synthetic','synthetic')).rejects.toThrow('Ritestimi personal');
  await expect(client.sendCoupon('test','synthetic','synthetic')).rejects.toThrow('Ritestimi personal');
  expect(network).not.toHaveBeenCalled();
});
