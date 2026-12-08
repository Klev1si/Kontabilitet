import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, UploadedFile as Upload, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { MAX_ATTACHMENT_BYTES, type UploadedFile } from '../attachments/attachments.service';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import {
  ListDocumentsSchema, ListRequestsSchema, MonthlySchema, PortalService, ProcessSchema, RejectSchema, RequestSchema, UploadSchema,
} from './portal.service';

/** Portali i klientit: dokumentet e ngarkuara dhe kërkesat e zyrës. */
@Controller('businesses/:businessId')
@UseGuards(BusinessGuard)
export class PortalController {
  constructor(private readonly portal: PortalService) {}

  @Get('portal/summary')
  @RequirePermission('documents.upload')
  summary(@Ctx() ctx: BusinessContext) {
    return this.portal.summary(ctx);
  }

  @Get('document-requests')
  @RequirePermission('documents.upload')
  requests(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(ListRequestsSchema)) q: z.infer<typeof ListRequestsSchema>) {
    return this.portal.listRequests(ctx, q);
  }

  @Post('document-requests')
  @RequirePermission('documents.manage')
  createRequest(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(RequestSchema)) body: z.infer<typeof RequestSchema>) {
    return this.portal.createRequest(ctx, body);
  }

  /** Kërkesat e zakonshme të muajit (ekstraktet, faturat e blerjes, pagat) */
  @Post('document-requests/monthly')
  @RequirePermission('documents.manage')
  monthly(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(MonthlySchema)) body: z.infer<typeof MonthlySchema>) {
    return this.portal.createMonthly(ctx, body);
  }

  @Post('document-requests/:id/cancel')
  @HttpCode(200)
  @RequirePermission('documents.manage')
  cancel(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.portal.setRequestStatus(ctx, id, 'cancelled');
  }

  /** Shënohet e marrë (p.sh. dokumenti erdhi me email ose në letër) */
  @Post('document-requests/:id/fulfill')
  @HttpCode(200)
  @RequirePermission('documents.manage')
  fulfill(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.portal.setRequestStatus(ctx, id, 'fulfilled');
  }

  @Post('document-requests/:id/reopen')
  @HttpCode(200)
  @RequirePermission('documents.manage')
  reopen(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.portal.setRequestStatus(ctx, id, 'open');
  }

  @Get('client-documents')
  @RequirePermission('documents.upload')
  documents(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(ListDocumentsSchema)) q: z.infer<typeof ListDocumentsSchema>) {
    return this.portal.listDocuments(ctx, q);
  }

  /** multipart/form-data: "file" dhe fushat kind, period (VVVV-MM), note, requestId */
  @Post('client-documents')
  @RequirePermission('documents.upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 } }))
  upload(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(UploadSchema)) body: z.infer<typeof UploadSchema>, @Upload() file: UploadedFile | undefined) {
    return this.portal.upload(ctx, file, body);
  }

  @Get('client-documents/:id/file')
  @RequirePermission('documents.upload')
  async file(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Query('inline') inline: string | undefined, @Res() res: Response) {
    const f = await this.portal.file(ctx, id);
    const pdf = f.mimeType === 'application/pdf';
    const show = inline === '1' && (pdf || f.mimeType.startsWith('image/'));
    res.setHeader('Content-Type', f.mimeType);
    res.setHeader('Content-Disposition', `${show ? 'inline' : 'attachment'}; filename="${f.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // PDF-ja shfaqet edhe brenda faqes (parapamja pranë formës së faturës); pa skripte, vetëm nga e njëjta origjinë
    res.setHeader('Content-Security-Policy', show && pdf
      ? "default-src 'none'; frame-ancestors 'self'"
      : "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox; frame-ancestors 'self'");
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(f.body);
  }

  @Post('client-documents/:id/process')
  @HttpCode(200)
  @RequirePermission('documents.manage')
  process(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(ProcessSchema)) body: z.infer<typeof ProcessSchema>) {
    return this.portal.process(ctx, id, body);
  }

  @Post('client-documents/:id/reject')
  @HttpCode(200)
  @RequirePermission('documents.manage')
  reject(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(RejectSchema)) body: z.infer<typeof RejectSchema>) {
    return this.portal.reject(ctx, id, body.reason);
  }

  @Post('client-documents/:id/withdraw')
  @HttpCode(200)
  @RequirePermission('documents.upload')
  withdraw(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.portal.withdraw(ctx, id);
  }
}
