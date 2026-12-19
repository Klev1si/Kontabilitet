import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UploadedFile as Upload, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { MAX_ATTACHMENT_BYTES, type UploadedFile } from '../attachments/attachments.service';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { OcrService } from './ocr.service';

/** Leximi automatik i faturave të blerjes: propozim për formën, asgjë nuk regjistrohet. */
@Controller('businesses/:businessId')
@UseGuards(BusinessGuard)
export class OcrController {
  constructor(private readonly ocr: OcrService) {}

  @Get('ocr/engine')
  engine() {
    return { engine: this.ocr.engine };
  }

  @Get('client-documents/:id/read')
  @RequirePermission('invoices.create')
  readDocument(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.ocr.readClientDocument(ctx, id);
  }

  @Post('ocr/invoice')
  @HttpCode(200)
  @RequirePermission('invoices.create')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 } }))
  readUpload(@Ctx() ctx: BusinessContext, @Upload() file: UploadedFile | undefined) {
    return this.ocr.readUpload(ctx, file);
  }
}
