import { Controller, Get, ParseUUIDPipe, Param, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { ReportsService } from './reports.service';

const Range = z.object({ from: z.iso.date(), to: z.iso.date() });
const IncomeQuery = Range.extend({ compare: z.enum(['0', '1']).optional() });
const AtDate = z.object({ date: z.iso.date() });
const Kind = z.enum(['sales', 'purchase']);

@Controller('businesses/:businessId/reports')
@UseGuards(BusinessGuard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('income-statement')
  @RequirePermission('reports.read')
  income(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(IncomeQuery)) q: z.infer<typeof IncomeQuery>) {
    return this.reports.incomeStatement(ctx, q.from, q.to, q.compare === '1');
  }

  @Get('cash-flow')
  @RequirePermission('reports.read')
  cashFlow(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(Range)) q: z.infer<typeof Range>) {
    return this.reports.cashFlow(ctx, q.from, q.to);
  }

  @Get('equity-changes')
  @RequirePermission('reports.read')
  equity(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(Range)) q: z.infer<typeof Range>) {
    return this.reports.equityChanges(ctx, q.from, q.to);
  }

  @Get('balance-sheet')
  @RequirePermission('reports.read')
  balanceSheet(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(AtDate)) q: z.infer<typeof AtDate>) {
    return this.reports.balanceSheet(ctx, q.date);
  }

  @Get('accounts/:accountId/ledger')
  @RequirePermission('reports.read')
  ledger(@Ctx() ctx: BusinessContext, @Param('accountId', ParseUUIDPipe) accountId: string, @Query(new ZodPipe(Range)) q: z.infer<typeof Range>) {
    return this.reports.accountLedger(ctx, accountId, q.from, q.to);
  }

  @Get('partners/:partnerId/statement')
  @RequirePermission('reports.read')
  statement(
    @Ctx() ctx: BusinessContext,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Query(new ZodPipe(Range.extend({ kind: Kind }))) q: z.infer<typeof Range> & { kind: z.infer<typeof Kind> },
  ) {
    return this.reports.partnerStatement(ctx, partnerId, q.kind, q.from, q.to);
  }

  @Get('aging')
  @RequirePermission('reports.read')
  aging(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(AtDate.extend({ kind: Kind }))) q: z.infer<typeof AtDate> & { kind: z.infer<typeof Kind> }) {
    return this.reports.aging(ctx, q.kind, q.date);
  }
}
