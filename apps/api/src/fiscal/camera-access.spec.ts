import { expect, it } from 'vitest';
import type { BusinessContext } from '../businesses/business-access';
import { FiscalController } from './fiscal.controller';
import type { FiscalService } from './fiscal.service';

it('limits the camera to the configured cashier and simulation', async () => {
  const ctx: BusinessContext = { userId: 'one', businessId: 'shop', role: 'cashier', permissions: ['fiscal.issue'] };
  const settings = async (environment = 'simulation') => {
    const service = {
      getSettings: async () => ({ environment }),
      isCameraTester: async (id: string) => id === 'two',
    } as unknown as FiscalService;
    return new FiscalController(service).settings(ctx);
  };
  expect(await settings()).not.toHaveProperty('cameraScanner');
  ctx.userId = 'two';
  expect(await settings()).toHaveProperty('cameraScanner', true);
  for (const env of ['test', 'production']) expect(await settings(env)).not.toHaveProperty('cameraScanner');
  ctx.permissions = ['fiscal.read'];
  expect(await settings()).not.toHaveProperty('cameraScanner');
});
