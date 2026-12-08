import { Controller, Get, Header, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import ExcelJS from 'exceljs';
import { ediSheet } from './edi';
import { VatService } from './vat.service';

const PeriodQuery = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
});
const CsvQuery = PeriodQuery.extend({ book: z.enum(['sales', 'purchase']) });
const EdiFileQuery = CsvQuery.extend({ format: z.enum(['xlsx', 'csv']).default('xlsx') });

@Controller('businesses/:businessId/vat')
@UseGuards(BusinessGuard)
export class VatController {
  constructor(private readonly vat: VatService) {}

  @Get()
  @RequirePermission('reports.read')
  period(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(PeriodQuery)) q: z.infer<typeof PeriodQuery>) {
    return this.vat.period(ctx, q.year, q.month);
  }

  @Get('book.csv')
  @RequirePermission('reports.read')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async csv(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(CsvQuery)) q: z.infer<typeof CsvQuery>, @Res() res: Response) {
    const { name, body } = await this.vat.csv(ctx, q.year, q.month, q.book);
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(body);
  }

  /** Librat dhe formulari TV sipas kutive të ATK-së. */
  @Get('edi')
  @RequirePermission('reports.read')
  edi(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(PeriodQuery)) q: z.infer<typeof PeriodQuery>) {
    return this.vat.edi(ctx, q.year, q.month);
  }

  /** Skedari i librit për ngarkim në EDI: Excel (fleta e parë, koka në rreshtin 1) ose CSV me ";". */
  @Get('edi/book')
  @RequirePermission('reports.read')
  async ediBook(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(EdiFileQuery)) q: z.infer<typeof EdiFileQuery>, @Res() res: Response) {
    const e = await this.vat.edi(ctx, q.year, q.month);
    const { header, body } = ediSheet(q.book, (q.book === 'sales' ? e.sales : e.purchases).rows);
    const name = `${q.book === 'sales' ? 'libri-i-shitjes' : 'libri-i-blerjes'}-edi-${q.year}-${String(q.month).padStart(2, '0')}`;
    res.setHeader('Cache-Control', 'no-store');
    if (q.format === 'csv') {
      const cell = (v: string | number) => {
        const s = typeof v === 'number' ? v.toFixed(2).replace('.', ',') : v;
        return /[;"\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
      };
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
      res.send('\ufeff' + [header, ...body].map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n');
      return;
    }
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Kontabilist';
    const ws = wb.addWorksheet(q.book === 'sales' ? 'Libri i Shitjes' : 'Libri i Blerjes');
    ws.addRow(header).font = { bold: true };
    for (const r of body) ws.addRow(r);
    header.forEach((h, i) => {
      const col = ws.getColumn(i + 1);
      col.width = i < 5 ? [12, 18, 30, 14, 16][i] : 14;
      if (i >= 5) col.numFmt = '0.00';
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
    res.send(Buffer.from(await wb.xlsx.writeBuffer()));
  }
}
