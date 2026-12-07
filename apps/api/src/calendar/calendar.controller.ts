import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Public, type AuthedRequest } from '../auth/auth.guard';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { CalendarService, DoneSchema, EventSchema, RangeSchema } from './calendar.service';

/** Kalendari i një biznesi dhe afatet e veta të tij. */
@Controller('businesses/:businessId/calendar')
@UseGuards(BusinessGuard)
export class BusinessCalendarController {
  constructor(private readonly cal: CalendarService) {}

  @Get()
  items(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(RangeSchema)) q: z.infer<typeof RangeSchema>) {
    return this.cal.business(ctx, q.from, q.to);
  }

  @Get('events')
  events(@Ctx() ctx: BusinessContext) {
    return this.cal.listEvents(ctx);
  }

  @Post('events')
  @RequirePermission('calendar.manage')
  create(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(EventSchema)) body: z.infer<typeof EventSchema>) {
    return this.cal.createEvent(ctx, body);
  }

  @Put('events/:id')
  @RequirePermission('calendar.manage')
  update(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(EventSchema)) body: z.infer<typeof EventSchema>) {
    return this.cal.updateEvent(ctx, id, body);
  }

  @Delete('events/:id')
  @HttpCode(204)
  @RequirePermission('calendar.manage')
  remove(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.cal.deleteEvent(ctx, id);
  }

  @Post('events/:id/done')
  @HttpCode(200)
  @RequirePermission('calendar.manage')
  done(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(DoneSchema)) body: z.infer<typeof DoneSchema>) {
    return this.cal.setDone(ctx, id, body.occurrence, true);
  }

  @Post('events/:id/undone')
  @HttpCode(200)
  @RequirePermission('calendar.manage')
  undone(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(DoneSchema)) body: z.infer<typeof DoneSchema>) {
    return this.cal.setDone(ctx, id, body.occurrence, false);
  }
}

/** Kalendari i të gjitha bizneseve të përdoruesit dhe lidhja për kalendarin e telefonit. */
@Controller()
export class CalendarController {
  constructor(private readonly cal: CalendarService) {}

  @Get('calendar')
  all(@Req() req: AuthedRequest, @Query(new ZodPipe(RangeSchema)) q: z.infer<typeof RangeSchema>) {
    return this.cal.all(req.userId, q.from, q.to);
  }

  @Get('me/calendar-feed')
  feed(@Req() req: AuthedRequest) {
    return this.cal.feedStatus(req.userId);
  }

  @Post('me/calendar-feed')
  @HttpCode(200)
  createFeed(@Req() req: AuthedRequest) {
    return this.cal.createFeed(req.userId);
  }

  @Delete('me/calendar-feed')
  @HttpCode(204)
  async deleteFeed(@Req() req: AuthedRequest) {
    await this.cal.deleteFeed(req.userId);
  }

  /** Lexohet nga Google/Apple/Outlook Calendar pa cookie: tokeni në lidhje është çelësi. */
  @Public()
  @Get('calendar/feed/:token')
  async ics(@Param('token') token: string, @Res() res: Response) {
    const userId = await this.cal.feedUser(token.replace(/\.ics$/, ''));
    if (!userId) throw new NotFoundException('Lidhja e kalendarit nuk vlen më');
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="kontabilist.ics"');
    res.setHeader('Cache-Control', 'private, max-age=900');
    res.send(await this.cal.ics(userId));
  }
}
