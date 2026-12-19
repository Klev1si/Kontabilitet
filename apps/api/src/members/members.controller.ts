import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Req, Res, UseGuards } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Response } from 'express';
import { z } from 'zod';
import { Public, type AuthedRequest } from '../auth/auth.guard';
import { setSession } from '../auth/session';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { InviteSchema, MembersService, RegisterByInviteSchema, RoleSchema } from './members.service';

@Controller('businesses/:businessId')
@UseGuards(BusinessGuard)
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Get('users')
  @RequirePermission('members.manage')
  list(@Ctx() ctx: BusinessContext) {
    return this.members.list(ctx);
  }

  @Post('invitations')
  @RequirePermission('members.manage')
  invite(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(InviteSchema)) body: z.infer<typeof InviteSchema>) {
    return this.members.invite(ctx, body);
  }

  @Post('invitations/:id/resend')
  @HttpCode(200)
  @RequirePermission('members.manage')
  resend(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.members.resend(ctx, id);
  }

  @Delete('invitations/:id')
  @RequirePermission('members.manage')
  revoke(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.members.revoke(ctx, id);
  }

  @Put('users/:userId')
  @RequirePermission('members.manage')
  setRole(@Ctx() ctx: BusinessContext, @Param('userId', ParseUUIDPipe) userId: string, @Body(new ZodPipe(RoleSchema)) body: z.infer<typeof RoleSchema>) {
    return this.members.setRole(ctx, userId, body.roleKey, body.expectedRoleKey);
  }

  @Delete('users/:userId')
  @RequirePermission('members.manage')
  remove(@Ctx() ctx: BusinessContext, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.members.remove(ctx, userId);
  }
}

/** Faqja e ftesës: e hapur pa kyçje (tokeni është sekreti), pranimi me llogarinë e duhur. */
@Controller('invitations/:token')
export class InvitationsController {
  constructor(
    private readonly members: MembersService,
    private readonly jwt: JwtService,
  ) {}

  @Public()
  @Get()
  preview(@Param('token') token: string) {
    return this.members.preview(token);
  }

  @Post('accept')
  @HttpCode(200)
  accept(@Req() req: AuthedRequest, @Param('token') token: string) {
    return this.members.accept(req.userId, token);
  }

  @Public()
  @Post('register')
  async register(@Param('token') token: string, @Body(new ZodPipe(RegisterByInviteSchema)) body: z.infer<typeof RegisterByInviteSchema>, @Res({ passthrough: true }) res: Response) {
    const r = await this.members.register(token, body);
    await setSession(this.jwt, res, r.userId);
    return r;
  }
}
