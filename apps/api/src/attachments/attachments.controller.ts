import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, UploadedFile as Upload, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { BusinessGuard, Ctx, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { ATTACHMENT_ENTITIES, AttachmentsService, MAX_ATTACHMENT_BYTES, type UploadedFile } from './attachments.service';

const Target = z.object({ entity: z.enum(ATTACHMENT_ENTITIES), entityId: z.uuid() });

/** Bashkëngjitjet e dokumenteve; leja kontrollohet sipas llojit të dokumentit (shih AttachmentsService). */
@Controller('businesses/:businessId/attachments')
@UseGuards(BusinessGuard)
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  @Get()
  list(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(Target)) q: z.infer<typeof Target>) {
    return this.attachments.list(ctx, q.entity, q.entityId);
  }

  /** multipart/form-data me fushën "file"; ?entity=invoice&entityId=... */
  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 } }))
  upload(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(Target)) q: z.infer<typeof Target>, @Upload() file: UploadedFile | undefined) {
    return this.attachments.upload(ctx, q.entity, q.entityId, file);
  }

  @Get(':id')
  async download(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Query('inline') inline: string | undefined, @Res() res: Response) {
    const f = await this.attachments.download(ctx, id);
    const show = inline === '1' && (f.mimeType === 'application/pdf' || f.mimeType.startsWith('image/'));
    res.setHeader('Content-Type', f.mimeType);
    res.setHeader('Content-Disposition', `${show ? 'inline' : 'attachment'}; filename="${f.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(f.body);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.attachments.remove(ctx, id);
  }
}
