import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { BankAccountSchema, BankService, ImportSchema, ListTxSchema, MatchSchema, type ImportInput, type MatchInput } from './bank.service';

const UnmatchSchema = z.object({ date: z.iso.date().optional() });
const IgnoreSchema = z.object({ ignored: z.boolean(), note: z.string().trim().max(300).optional() });
const OpenQuery = z.object({ kind: z.enum(['sales', 'purchase']).optional() });

@Controller('businesses/:businessId/bank')
@UseGuards(BusinessGuard)
export class BankController {
  constructor(private readonly bank: BankService) {}

  @Get('accounts')
  @RequirePermission('bank.read')
  accounts(@Ctx() ctx: BusinessContext) {
    return this.bank.listAccounts(ctx);
  }

  @Post('accounts')
  @RequirePermission('bank.manage')
  createAccount(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(BankAccountSchema)) body: z.infer<typeof BankAccountSchema>) {
    return this.bank.createAccount(ctx, body);
  }

  @Post('accounts/:id/import')
  @RequirePermission('bank.manage')
  import(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(ImportSchema)) body: ImportInput) {
    return this.bank.importStatement(ctx, id, body);
  }

  @Get('transactions')
  @RequirePermission('bank.read')
  transactions(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(ListTxSchema)) q: z.infer<typeof ListTxSchema>) {
    return this.bank.listTransactions(ctx, q);
  }

  @Get('open-invoices')
  @RequirePermission('bank.read')
  openInvoices(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(OpenQuery)) q: z.infer<typeof OpenQuery>) {
    return this.bank.listOpenInvoices(ctx, q.kind);
  }

  @Post('transactions/:id/match')
  @HttpCode(200)
  @RequirePermission('bank.manage')
  match(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(MatchSchema)) body: MatchInput) {
    return this.bank.match(ctx, id, body);
  }

  @Post('transactions/:id/unmatch')
  @HttpCode(200)
  @RequirePermission('bank.manage')
  unmatch(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(UnmatchSchema)) body: z.infer<typeof UnmatchSchema>) {
    return this.bank.unmatch(ctx, id, body.date);
  }

  @Post('transactions/:id/ignore')
  @HttpCode(200)
  @RequirePermission('bank.manage')
  ignore(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(IgnoreSchema)) body: z.infer<typeof IgnoreSchema>) {
    return this.bank.setIgnored(ctx, id, body.ignored, body.note);
  }
}
