import { Controller, Get, Header, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { VatService } from './vat.service';

const PeriodQuery = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
});
const CsvQuery = PeriodQuery.extend({ book: z.enum(['sales', 'purchase']) });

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
}
