import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { EmployeeSchema, EmployeeUpdateSchema, PayrollService, RunSchema, type RunInput } from './payroll.service';

const CancelSchema = z.object({ date: z.iso.date().optional() });
const BookQuery = z.object({ year: z.coerce.number().int().min(2000).max(2100) });
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const ListQuery = z.object({ year: z.coerce.number().int().optional() });

@Controller('businesses/:businessId/payroll')
@UseGuards(BusinessGuard)
export class PayrollController {
  constructor(private readonly payroll: PayrollService) {}

  @Get('employees')
  @RequirePermission('payroll.read')
  employees(@Ctx() ctx: BusinessContext) {
    return this.payroll.listEmployees(ctx);
  }

  @Post('employees')
  @RequirePermission('payroll.manage')
  createEmployee(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(EmployeeSchema)) body: z.infer<typeof EmployeeSchema>) {
    return this.payroll.createEmployee(ctx, body);
  }

  @Patch('employees/:id')
  @RequirePermission('payroll.manage')
  updateEmployee(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(EmployeeUpdateSchema)) body: z.infer<typeof EmployeeUpdateSchema>) {
    return this.payroll.updateEmployee(ctx, id, body);
  }

  @Delete('employees/:id')
  @HttpCode(204)
  @RequirePermission('payroll.manage')
  deleteEmployee(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.payroll.deleteEmployee(ctx, id);
  }

  @Post('preview')
  @HttpCode(200)
  @RequirePermission('payroll.read')
  preview(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(RunSchema)) body: RunInput) {
    return this.payroll.preview(ctx, body);
  }

  @Get('book')
  @RequirePermission('payroll.read')
  book(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(BookQuery)) q: z.infer<typeof BookQuery>) {
    return this.payroll.book(ctx, q.year);
  }

  @Get('book.xlsx')
  @RequirePermission('payroll.read')
  async bookXlsx(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(BookQuery)) q: z.infer<typeof BookQuery>, @Res() res: Response) {
    const f = await this.payroll.bookXlsx(ctx, q.year);
    res.setHeader('Content-Type', XLSX);
    res.setHeader('Content-Disposition', `attachment; filename="${f.fileName}"`);
    res.send(f.data);
  }

  @Get('runs')
  @RequirePermission('payroll.read')
  runs(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(ListQuery)) q: z.infer<typeof ListQuery>) {
    return this.payroll.listRuns(ctx, q.year);
  }

  @Post('runs')
  @RequirePermission('payroll.manage')
  createRun(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(RunSchema)) body: RunInput) {
    return this.payroll.createRun(ctx, body);
  }

  @Get('runs/:id')
  @RequirePermission('payroll.read')
  run(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.payroll.getRun(ctx, id);
  }

  @Post('runs/:id/cancel')
  @RequirePermission('payroll.manage')
  cancel(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(CancelSchema)) body: z.infer<typeof CancelSchema>) {
    return this.payroll.cancelRun(ctx, id, body.date);
  }

  @Get('runs/:id/declaration.csv')
  @RequirePermission('payroll.read')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async csv(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const { name, body } = await this.payroll.declarationCsv(ctx, id);
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(body);
  }
}
