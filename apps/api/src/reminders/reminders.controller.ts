import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import type { AuthedRequest } from '../auth/auth.guard';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { RemindersService, RemindSchema, SettingsSchema, UserSettingsSchema } from './reminders.service';

const DateQuery = z.object({ date: z.iso.date().optional() });

@Controller('businesses/:businessId')
@UseGuards(BusinessGuard)
export class RemindersController {
  constructor(private readonly rem: RemindersService) {}

  @Get('reminders/settings')
  @RequirePermission('invoices.read')
  settings(@Ctx() ctx: BusinessContext) {
    return this.rem.getSettings(ctx);
  }

  @Put('reminders/settings')
  @RequirePermission('invoices.issue')
  updateSettings(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(SettingsSchema)) body: z.infer<typeof SettingsSchema>) {
    return this.rem.updateSettings(ctx, body);
  }

  /** Parapamja: kujtesat që dalin sot (ose në datën e dhënë). */
  @Get('reminders/due')
  @RequirePermission('invoices.read')
  due(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(DateQuery)) q: z.infer<typeof DateQuery>) {
    return this.rem.due(ctx, q.date);
  }

  /** Dërgo tani kujtesat e ditës (edhe kur dërgimi automatik është i fikur). */
  @Post('reminders/run')
  @HttpCode(200)
  @RequirePermission('invoices.issue')
  run(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(DateQuery)) body: z.infer<typeof DateQuery>) {
    return this.rem.run(ctx, body.date);
  }

  @Post('invoices/:id/remind')
  @HttpCode(200)
  @RequirePermission('invoices.issue')
  remind(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(RemindSchema)) body: z.infer<typeof RemindSchema>) {
    return this.rem.remind(ctx, id, body);
  }

  @Get('invoices/:id/reminders')
  @RequirePermission('invoices.read')
  history(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.rem.history(ctx, id);
  }

  @Get('emails')
  @RequirePermission('invoices.read')
  emails(@Ctx() ctx: BusinessContext) {
    return this.rem.emails(ctx);
  }

  @Get('emails/:id')
  @RequirePermission('invoices.read')
  email(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.rem.getEmail(ctx, id);
  }
}

/** Parapëlqimet e njoftimeve të përdoruesit të kyçur. */
@Controller('me/notifications')
export class NotificationsController {
  constructor(private readonly rem: RemindersService) {}

  @Get()
  get(@Req() req: AuthedRequest) {
    return this.rem.getUserSettings(req.userId);
  }

  @Put()
  put(@Req() req: AuthedRequest, @Body(new ZodPipe(UserSettingsSchema)) body: z.infer<typeof UserSettingsSchema>) {
    return this.rem.updateUserSettings(req.userId, body);
  }
}
