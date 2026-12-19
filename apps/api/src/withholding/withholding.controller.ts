import { Controller, Get, Header, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { WithholdingService } from './withholding.service';

const Year = z.object({ year: z.coerce.number().int().min(2000).max(2100) });
const Period = Year.extend({ month: z.coerce.number().int().min(1).max(12) });

@Controller('businesses/:businessId/withholding')
@UseGuards(BusinessGuard)
export class WithholdingController {
  constructor(private readonly wht: WithholdingService) {}

  @Get('categories')
  @RequirePermission('invoices.read')
  categories() {
    return this.wht.categories();
  }

  @Get()
  @RequirePermission('reports.read')
  period(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(Period)) q: z.infer<typeof Period>) {
    return this.wht.period(ctx, q.year, q.month);
  }

  @Get('annual')
  @RequirePermission('reports.read')
  annual(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(Year)) q: z.infer<typeof Year>) {
    return this.wht.annual(ctx, q.year);
  }

  @Get('period.csv')
  @RequirePermission('reports.read')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async periodCsv(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(Period)) q: z.infer<typeof Period>, @Res() res: Response) {
    const { name, body } = await this.wht.periodCsv(ctx, q.year, q.month);
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(body);
  }

  @Get('annual.csv')
  @RequirePermission('reports.read')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async annualCsv(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(Year)) q: z.infer<typeof Year>, @Res() res: Response) {
    const { name, body } = await this.wht.annualCsv(ctx, q.year);
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(body);
  }
}
