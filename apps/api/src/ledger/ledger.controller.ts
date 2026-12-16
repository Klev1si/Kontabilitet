import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { CreateAccountSchema, CreateEntrySchema, LedgerService, type CreateEntryInput } from './ledger.service';

const DateRange = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() });
const YearQuery = z.object({ year: z.coerce.number().int().min(2000).max(2100) });
const ReverseSchema = z.object({ date: z.iso.date().optional() });

@Controller('businesses/:businessId')
@UseGuards(BusinessGuard)
export class LedgerController {
  constructor(private readonly ledger: LedgerService) {}

  @Get('accounts')
  @RequirePermission('accounts.read')
  accounts(@Ctx() ctx: BusinessContext) {
    return this.ledger.listAccounts(ctx);
  }

  @Post('accounts')
  @RequirePermission('accounts.manage')
  createAccount(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(CreateAccountSchema)) body: z.infer<typeof CreateAccountSchema>) {
    return this.ledger.createAccount(ctx, body);
  }

  @Get('journal')
  @RequirePermission('journal.read')
  entries(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(DateRange)) q: z.infer<typeof DateRange>) {
    return this.ledger.listEntries(ctx, q.from, q.to);
  }

  @Get('journal/:id')
  @RequirePermission('journal.read')
  entry(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.ledger.getEntry(ctx, id);
  }

  @Post('journal')
  @RequirePermission('journal.create')
  create(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(CreateEntrySchema)) body: CreateEntryInput) {
    if (body.post && !ctx.permissions.includes('journal.post')) body.post = false;
    return this.ledger.createEntry(ctx, body);
  }

  @Post('journal/:id/post')
  @HttpCode(200)
  @RequirePermission('journal.post')
  post(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.ledger.postEntry(ctx, id);
  }

  @Post('journal/:id/reverse')
  @RequirePermission('journal.reverse')
  reverse(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(ReverseSchema)) body: z.infer<typeof ReverseSchema>) {
    return this.ledger.reverseEntry(ctx, id, body.date);
  }

  @Delete('journal/:id')
  @HttpCode(204)
  @RequirePermission('journal.create')
  remove(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.ledger.deleteDraft(ctx, id);
  }

  @Get('reports/trial-balance')
  @RequirePermission('reports.read')
  trialBalance(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(DateRange)) q: z.infer<typeof DateRange>) {
    return this.ledger.trialBalance(ctx, q.from, q.to);
  }

  @Get('periods')
  @RequirePermission('journal.read')
  periods(@Ctx() ctx: BusinessContext) {
    return this.ledger.listPeriods(ctx);
  }

  @Get('periods/overview')
  @RequirePermission('journal.read')
  overview(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(YearQuery)) q: z.infer<typeof YearQuery>) {
    return this.ledger.periodOverview(ctx, q.year);
  }

  @Post('periods/:year/:month/reopen')
  @HttpCode(200)
  @RequirePermission('period.reopen')
  reopen(@Ctx() ctx: BusinessContext, @Param('year', ParseIntPipe) year: number, @Param('month', ParseIntPipe) month: number) {
    return this.ledger.reopenPeriod(ctx, year, month);
  }

  @Post('periods/:year/:month/close')
  @HttpCode(200)
  @RequirePermission('period.close')
  close(@Ctx() ctx: BusinessContext, @Param('year', ParseIntPipe) year: number, @Param('month', ParseIntPipe) month: number) {
    return this.ledger.closePeriod(ctx, year, month);
  }

  @Get('year-closings/:year')
  @RequirePermission('journal.read')
  yearClose(@Ctx() ctx: BusinessContext, @Param('year', ParseIntPipe) year: number) {
    return this.ledger.yearCloseOverview(ctx, year);
  }

  @Post('year-closings/:year/close')
  @HttpCode(200)
  @RequirePermission('period.close')
  closeYear(@Ctx() ctx: BusinessContext, @Param('year', ParseIntPipe) year: number) {
    return this.ledger.closeYear(ctx, year);
  }

  @Post('year-closings/:year/reopen')
  @HttpCode(200)
  @RequirePermission('period.reopen')
  reopenYear(@Ctx() ctx: BusinessContext, @Param('year', ParseIntPipe) year: number) {
    return this.ledger.reopenYear(ctx, year);
  }

  /** Kontrolli i integritetit të regjistrit të auditimit (zinxhiri hash). */
  @Get('audit/verify')
  @RequirePermission('reports.read')
  verifyAudit(@Ctx() ctx: BusinessContext) {
    return this.ledger.verifyAudit(ctx);
  }

}
