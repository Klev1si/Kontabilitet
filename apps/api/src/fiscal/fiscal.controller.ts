import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { ATK_CATEGORIES, ATK_UNITS, CATALOG_OFFICIAL } from './atk/catalog';
import { DeviceSchema, FiscalService, type DeviceInput } from './fiscal.service';

/** SEF: pajisja fiskale, kuponët dhe ngjarjet teknike të një biznesi. */
@Controller('businesses/:businessId/fiscal')
@UseGuards(BusinessGuard)
export class FiscalController {
  constructor(private readonly fiscal: FiscalService) {}

  /** Njësitë matëse dhe kategoritë e ATK-së për rreshtat e faturës dhe kuponit. */
  @Get('catalog')
  @RequirePermission('invoices.read')
  catalog() {
    return { official: CATALOG_OFFICIAL, units: ATK_UNITS, categories: ATK_CATEGORIES };
  }

  @Get('device')
  @RequirePermission('business.read')
  device(@Ctx() ctx: BusinessContext) {
    return this.fiscal.getDevice(ctx).then((d) => d ?? {});
  }

  @Put('device')
  @RequirePermission('fiscal.manage')
  saveDevice(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(DeviceSchema)) body: DeviceInput) {
    return this.fiscal.saveDevice(ctx, body);
  }

  @Post('device/onboard')
  @HttpCode(200)
  @RequirePermission('fiscal.manage')
  onboard(@Ctx() ctx: BusinessContext) {
    return this.fiscal.onboard(ctx);
  }

  @Get('coupons')
  @RequirePermission('invoices.read')
  coupons(@Ctx() ctx: BusinessContext) {
    return this.fiscal.listCoupons(ctx);
  }

  @Post('coupons/:id/send')
  @HttpCode(200)
  @RequirePermission('invoices.issue')
  send(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.fiscal.resend(ctx, id);
  }

  /** Regjistron printimin; përgjigja tregon nëse ky printim është kopje. */
  @Post('coupons/:id/prints')
  @HttpCode(200)
  @RequirePermission('invoices.read')
  print(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.fiscal.recordPrint(ctx, id);
  }

  @Get('events')
  @RequirePermission('invoices.read')
  events(@Ctx() ctx: BusinessContext) {
    return this.fiscal.listEvents(ctx);
  }
}
