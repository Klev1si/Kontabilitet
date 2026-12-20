import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, StreamableFile, UploadedFile as Upload, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { MAX_ATTACHMENT_BYTES, type UploadedFile } from '../attachments/attachments.service';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { OcrService } from './ocr.service';
import { saleTemplate } from './sales-import';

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

  @Get('ocr/sales/template.xlsx')
  @RequirePermission('invoices.create')
  async saleTemplate() {
    return new StreamableFile(await saleTemplate(), {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: 'attachment; filename="fatura-e-shitjes.xlsx"',
    });
  }

  @Post('ocr/sales')
  @HttpCode(200)
  @RequirePermission('invoices.create')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 } }))
  readSale(@Ctx() ctx: BusinessContext, @Upload() file: UploadedFile | undefined) {
    return this.ocr.readSalesUpload(ctx, file);
  }

  @Post('ocr/invoice')
  @HttpCode(200)
  @RequirePermission('invoices.create')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 } }))
  readUpload(@Ctx() ctx: BusinessContext, @Upload() file: UploadedFile | undefined) {
    return this.ocr.readUpload(ctx, file);
  }
}
