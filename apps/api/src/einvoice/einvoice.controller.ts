import { Controller, Get, Param, ParseUUIDPipe, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { EInvoiceService } from './einvoice.service';

/** E-fatura XML (UBL 2.1 / EN 16931) dhe kanalet e dërgimit. */
@Controller('businesses/:businessId')
@UseGuards(BusinessGuard)
export class EInvoiceController {
  constructor(private readonly einvoice: EInvoiceService) {}

  @Get('einvoice/channels')
  channels() {
    return this.einvoice.channels();
  }

  @Get('invoices/:id/ubl')
  @RequirePermission('invoices.read')
  async invoice(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    send(res, await this.einvoice.invoiceXml(ctx, id));
  }

  @Get('credit-notes/:id/ubl')
  @RequirePermission('invoices.read')
  async creditNote(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    send(res, await this.einvoice.creditNoteXml(ctx, id));
  }
}

function send(res: Response, d: { xml: string; fileName: string }) {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${d.fileName}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(d.xml);
}
