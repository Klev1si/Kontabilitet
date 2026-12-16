import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import {
  BookQuery, CalculateSchema, CancelRunSchema, CreateRunSchema, EmployeeSchema, EmployeeUpdateSchema, PayRunSchema, PayrollService,
  RunListQuery, UpdateRunSchema, type EmployeeInput,
} from './payroll.service';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

@Controller('businesses/:businessId/payroll')
@UseGuards(BusinessGuard)
export class PayrollController {
  constructor(private readonly payroll: PayrollService) {}

  @Get('employees')
  @RequirePermission('payroll.read')
  listEmployees(@Ctx() ctx: BusinessContext) {
    return this.payroll.listEmployees(ctx);
  }

  @Get('employees/:id')
  @RequirePermission('payroll.read')
  getEmployee(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.payroll.getEmployee(ctx, id);
  }

  @Post('employees')
  @RequirePermission('payroll.manage')
  createEmployee(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(EmployeeSchema)) body: EmployeeInput) {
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

  /** Llogaritësi bruto ↔ neto sipas rregullave të muajit. */
  @Get('calculate')
  @RequirePermission('payroll.read')
  calculate(@Query(new ZodPipe(CalculateSchema)) q: z.infer<typeof CalculateSchema>) {
    return this.payroll.calculate(q);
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
  listRuns(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(RunListQuery)) q: z.infer<typeof RunListQuery>) {
    return this.payroll.listRuns(ctx, q);
  }

  @Get('runs/:id')
  @RequirePermission('payroll.read')
  getRun(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.payroll.getRun(ctx, id);
  }

  @Get('runs/:id/export.xlsx')
  @RequirePermission('payroll.read')
  async runXlsx(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const f = await this.payroll.runXlsx(ctx, id);
    res.setHeader('Content-Type', XLSX);
    res.setHeader('Content-Disposition', `attachment; filename="${f.fileName}"`);
    res.send(f.data);
  }

  @Post('runs')
  @RequirePermission('payroll.manage')
  createRun(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(CreateRunSchema)) body: z.infer<typeof CreateRunSchema>) {
    return this.payroll.createRun(ctx, body);
  }

  @Patch('runs/:id')
  @RequirePermission('payroll.manage')
  updateRun(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(UpdateRunSchema)) body: z.infer<typeof UpdateRunSchema>) {
    return this.payroll.updateRun(ctx, id, body);
  }

  @Delete('runs/:id')
  @HttpCode(204)
  @RequirePermission('payroll.manage')
  deleteRun(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.payroll.deleteRun(ctx, id);
  }

  @Post('runs/:id/post')
  @HttpCode(200)
  @RequirePermission('payroll.post')
  postRun(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.payroll.postRun(ctx, id);
  }

  @Post('runs/:id/pay')
  @HttpCode(200)
  @RequirePermission('payroll.post')
  payRun(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(PayRunSchema)) body: z.infer<typeof PayRunSchema>) {
    return this.payroll.payRun(ctx, id, body);
  }

  @Post('runs/:id/cancel')
  @HttpCode(200)
  @RequirePermission('payroll.post')
  cancelRun(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(CancelRunSchema)) body: z.infer<typeof CancelRunSchema>) {
    return this.payroll.cancelRun(ctx, id, body);
  }
}
