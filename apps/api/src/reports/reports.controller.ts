import { Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { ReportsService } from './reports.service';

const DateRange = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() });
const AsOf = z.object({ asOf: z.iso.date() });
const BookQuery = z.object({ kind: z.enum(['sale', 'purchase']), from: z.iso.date(), to: z.iso.date() });

@Controller('businesses/:businessId/reports')
@UseGuards(BusinessGuard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('income-statement')
  @RequirePermission('reports.read')
  income(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(DateRange)) q: z.infer<typeof DateRange>) {
    return this.reports.incomeStatement(ctx, q.from, q.to);
  }

  @Get('balance-sheet')
  @RequirePermission('reports.read')
  balance(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(AsOf)) q: z.infer<typeof AsOf>) {
    return this.reports.balanceSheet(ctx, q.asOf);
  }

  @Get('vat-book')
  @RequirePermission('reports.read')
  vatBook(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(BookQuery)) q: z.infer<typeof BookQuery>) {
    return this.reports.vatBook(ctx, q.kind, q.from, q.to);
  }

  /** Skedari Excel për ngarkim te EDI (Shërbimet → Libri i Shitjes / Libri i Blerjes → Ngarko Librin). */
  @Get('vat-book/edi.xlsx')
  @RequirePermission('reports.read')
  async vatBookXlsx(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(BookQuery)) q: z.infer<typeof BookQuery>, @Res() res: Response) {
    const f = await this.reports.vatBookXlsx(ctx, q.kind, q.from, q.to);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${f.fileName}"`);
    res.send(f.data);
  }
}
