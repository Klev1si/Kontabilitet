import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { PositionSchema, PositionsSchema, ProjectSchema, ProjectsService, SituationSchema } from './projects.service';

/** Projektet / qendrat e kostos, preventivi dhe situacionet e ndërtimit. */
@Controller('businesses/:businessId/projects')
@UseGuards(BusinessGuard)
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  list(@Ctx() ctx: BusinessContext) {
    return this.projects.list(ctx);
  }

  @Post()
  @RequirePermission('projects.manage')
  create(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(ProjectSchema)) body: z.infer<typeof ProjectSchema>) {
    return this.projects.create(ctx, body);
  }

  @Get(':id')
  get(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.projects.get(ctx, id);
  }

  @Put(':id')
  @RequirePermission('projects.manage')
  update(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(ProjectSchema)) body: z.infer<typeof ProjectSchema>) {
    return this.projects.update(ctx, id, body);
  }

  @Post(':id/close')
  @HttpCode(200)
  @RequirePermission('projects.manage')
  close(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.projects.setStatus(ctx, id, 'closed');
  }

  @Post(':id/reopen')
  @HttpCode(200)
  @RequirePermission('projects.manage')
  reopen(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.projects.setStatus(ctx, id, 'active');
  }

  @Post(':id/positions')
  @RequirePermission('projects.manage')
  addPositions(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(PositionsSchema)) body: z.infer<typeof PositionsSchema>) {
    return this.projects.addPositions(ctx, id, body);
  }

  @Put(':id/positions/:positionId')
  @RequirePermission('projects.manage')
  updatePosition(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Param('positionId', ParseUUIDPipe) positionId: string,
    @Body(new ZodPipe(PositionSchema)) body: z.infer<typeof PositionSchema>) {
    return this.projects.updatePosition(ctx, id, positionId, body);
  }

  @Delete(':id/positions/:positionId')
  @RequirePermission('projects.manage')
  deletePosition(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Param('positionId', ParseUUIDPipe) positionId: string) {
    return this.projects.deletePosition(ctx, id, positionId);
  }

  /** Situacioni krijon faturën e shitjes në draft; lëshimi i saj bëhet nga faqja e faturës. */
  @Post(':id/situations')
  @RequirePermission('projects.manage')
  situation(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(SituationSchema)) body: z.infer<typeof SituationSchema>) {
    return this.projects.createSituation(ctx, id, body);
  }

  @Get(':id/situations/:situationId')
  getSituation(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Param('situationId', ParseUUIDPipe) situationId: string) {
    return this.projects.situation(ctx, id, situationId);
  }
}
