import { controlReportCsv } from './control-report';
import { units, categories } from './atk-catalog';
import { Header, StreamableFile, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { CouponQuery, CouponSchema, DeviceSchema, DeviceUpdateSchema, FiscalService, ReturnSchema, SettingsSchema, type CouponInput, type ReturnInput } from './fiscal.service';

const ControlQuery = z.object({
  from: z.iso.date(), to: z.iso.date(),
  env: z.enum(['simulation', 'test', 'production']).default('simulation'),
}).refine(q => q.from <= q.to);

const AuthorityRequest = z.object({
  deviceId: z.uuid(), date: z.iso.date(), authority: z.string().trim().min(2).max(120),
  reference: z.string().trim().min(2).max(120), confirmed: z.literal(true),
  localIds: z.array(z.uuid()).max(3000),
}).strict();

@Controller('businesses/:businessId/fiscal')
@UseGuards(BusinessGuard)
export class FiscalController {
  constructor(private readonly fiscal: FiscalService) {}

  @Post('reports/untransmitted')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('fiscal.manage')
  requestedExport(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(AuthorityRequest)) q: z.infer<typeof AuthorityRequest>) {
    return this.fiscal.untransmitted(ctx, q);
  }

  @Get('reports/control')
  @RequirePermission('fiscal.read')
  async control(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(ControlQuery)) q: z.infer<typeof ControlQuery>) {
    return (await this.fiscal.controlReport(ctx, q.from, q.to, q.env)).report;
  }

  @Get('reports/control.csv')
  @RequirePermission('fiscal.read')
  @Header('Content-Disposition', 'attachment; filename="control.csv"')
  async csv(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(ControlQuery)) q: z.infer<typeof ControlQuery>) {
    const { name, report } = await this.fiscal.controlReport(ctx, q.from, q.to, q.env);
    return new StreamableFile(Buffer.from(controlReportCsv(report, name)), { type: 'text/csv; charset=utf-8' });
  }

  @Get('settings')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('fiscal.read', 'fiscal.issue')
  async settings(@Ctx() ctx: BusinessContext) {
    const settings = { ...await this.fiscal.getSettings(ctx), catalog: { units, categories } };
    if (settings.environment === 'simulation' && ctx.permissions.includes('fiscal.issue') && await this.fiscal.isCameraTester(ctx.userId)) {
      return { ...settings, cameraScanner: true };
    }
    return settings;
  }

  @Put('settings')
  @RequirePermission('fiscal.manage')
  saveSettings(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(SettingsSchema)) body: z.infer<typeof SettingsSchema>) {
    return this.fiscal.saveSettings(ctx, body);
  }

  @Get('devices/health')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('fiscal.read')
  health(@Ctx() ctx: BusinessContext) {
    return this.fiscal.deviceHealth(ctx);
  }

  @Get('devices/:id/attempts')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('audit.read')
  attempts(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string,
    @Query('date', new ZodPipe(z.iso.date())) date: string) {
    return this.fiscal.attempts(ctx, id, date);
  }

  @Get('devices')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('fiscal.read', 'fiscal.issue')
  devices(@Ctx() ctx: BusinessContext) {
    return this.fiscal.listDevices(ctx);
  }

  @Post('devices')
  @RequirePermission('fiscal.manage')
  createDevice(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(DeviceSchema)) body: z.infer<typeof DeviceSchema>) {
    return this.fiscal.createDevice(ctx, body);
  }

  @Patch('devices/:id')
  @RequirePermission('fiscal.manage')
  updateDevice(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(DeviceUpdateSchema)) body: z.infer<typeof DeviceUpdateSchema>) {
    return this.fiscal.updateDevice(ctx, id, body);
  }

  @Get('coupons')
  @RequirePermission('fiscal.read')
  list(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(CouponQuery)) q: z.infer<typeof CouponQuery>) {
    return this.fiscal.list(ctx, q);
  }

  @Post('coupons')
  @RequirePermission('fiscal.issue')
  issue(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(CouponSchema)) body: CouponInput) {
    return this.fiscal.issue(ctx, body);
  }

  /** Artikujt për arkën: vetëm emri, kodi dhe çmimi i shitjes (pa kosto e gjendje). */
  @Get('items')
  @RequirePermission('fiscal.issue')
  items(@Ctx() ctx: BusinessContext) {
    return this.fiscal.posItems(ctx);
  }

  /** Arkëtari pa fiscal.read sheh vetëm kuponët e vet (për shtypjen pas shitjes). */
  @Get('coupons/:id')
  @RequirePermission('fiscal.read', 'fiscal.issue')
  get(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.fiscal.get(ctx, id);
  }

  @Post('coupons/:id/prints')
  @RequirePermission('fiscal.read', 'fiscal.issue')
  print(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.fiscal.recordPrint(ctx, id);
  }

  @Post('coupons/:id/cancel')
  @RequirePermission('fiscal.return')
  cancel(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(z.object({ reason: z.string().trim().min(1).max(240) }))) body: { reason: string }) {
    return this.fiscal.cancel(ctx, id, body.reason);
  }

  @Post('coupons/:id/return')
  @RequirePermission('fiscal.return')
  returnItems(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(ReturnSchema)) body: ReturnInput) {
    return this.fiscal.returnItems(ctx, id, body);
  }

  @Post('self-test')
  @HttpCode(200)
  @RequirePermission('fiscal.manage')
  selfTest(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(z.object({ deviceId: z.uuid() }))) body: { deviceId: string }) {
    return this.fiscal.selfTest(ctx, body.deviceId);
  }

  @Post('send-pending')
  @HttpCode(200)
  @RequirePermission('fiscal.issue')
  sendPending(@Ctx() ctx: BusinessContext) {
    return this.fiscal.sendPending(ctx);
  }

  @Get('daily')
  @RequirePermission('fiscal.read')
  daily(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(z.object({ date: z.iso.date() }))) q: { date: string }) {
    return this.fiscal.daily(ctx, q.date);
  }
}
