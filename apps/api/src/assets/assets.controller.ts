import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { AssetSchema, AssetUpdateSchema, AssetsService, DisposeSchema, RunSchema, type AssetInput } from './assets.service';

const CancelSchema = z.object({ date: z.iso.date().optional() });
const YearQuery = z.object({ year: z.coerce.number().int().min(2019).max(2100) });

@Controller('businesses/:businessId/assets')
@UseGuards(BusinessGuard)
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  @Get()
  @RequirePermission('assets.read')
  list(@Ctx() ctx: BusinessContext) {
    return this.assets.list(ctx);
  }

  @Get('tax-categories')
  @RequirePermission('assets.read')
  categories() {
    return this.assets.taxCategories();
  }

  @Get('tax-report')
  @RequirePermission('assets.read')
  taxReport(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(YearQuery)) q: z.infer<typeof YearQuery>) {
    return this.assets.taxReport(ctx, q.year);
  }

  @Post('depreciation/preview')
  @HttpCode(200)
  @RequirePermission('assets.read')
  preview(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(RunSchema)) b: z.infer<typeof RunSchema>) {
    return this.assets.preview(ctx, b.year, b.month);
  }

  @Get('depreciation')
  @RequirePermission('assets.read')
  runs(@Ctx() ctx: BusinessContext) {
    return this.assets.listRuns(ctx);
  }

  @Post('depreciation')
  @RequirePermission('assets.manage')
  createRun(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(RunSchema)) b: z.infer<typeof RunSchema>) {
    return this.assets.createRun(ctx, b.year, b.month);
  }

  @Get('depreciation/:id')
  @RequirePermission('assets.read')
  run(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.getRun(ctx, id);
  }

  @Post('depreciation/:id/cancel')
  @HttpCode(200)
  @RequirePermission('assets.manage')
  cancel(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(CancelSchema)) b: z.infer<typeof CancelSchema>) {
    return this.assets.cancelRun(ctx, id, b.date);
  }

  @Post()
  @RequirePermission('assets.manage')
  create(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(AssetSchema)) b: AssetInput) {
    return this.assets.create(ctx, b);
  }

  @Get(':id')
  @RequirePermission('assets.read')
  get(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.get(ctx, id);
  }

  @Patch(':id')
  @RequirePermission('assets.manage')
  update(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(AssetUpdateSchema)) b: Partial<AssetInput>) {
    return this.assets.update(ctx, id, b);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('assets.manage')
  remove(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.remove(ctx, id);
  }

  @Post(':id/dispose')
  @HttpCode(200)
  @RequirePermission('assets.manage')
  dispose(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(DisposeSchema)) b: z.infer<typeof DisposeSchema>) {
    return this.assets.dispose(ctx, id, b);
  }
}
