import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { CreditNoteDocumentsService, SendCreditNoteSchema } from './credit-note-documents.service';

@Controller('businesses/:businessId/credit-notes/:id')
@UseGuards(BusinessGuard)
export class CreditNoteDocumentsController {
  constructor(private readonly docs: CreditNoteDocumentsService) {}

  /** PDF-ja e notës së kreditit / kthimit të mallit, për ta hapur në shfletues. */
  @Get('pdf')
  @RequirePermission('invoices.read')
  async pdf(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const d = await this.docs.pdf(ctx, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${d.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(d.body);
  }

  @Post('email')
  @HttpCode(200)
  @RequirePermission('invoices.issue')
  send(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(SendCreditNoteSchema)) body: z.infer<typeof SendCreditNoteSchema>) {
    return this.docs.send(ctx, id, body);
  }

  @Get('emails')
  @RequirePermission('invoices.read')
  emails(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.docs.history(ctx, id);
  }
}
