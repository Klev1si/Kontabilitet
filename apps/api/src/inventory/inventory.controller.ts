import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { ComponentsSchema, DocumentQuery, DocumentSchema, InventoryService, ProductionSchema, ItemSchema, ItemUpdateSchema, WarehouseSchema, type DocumentInput } from './inventory.service';
import { ItemImportService, MAX_IMPORT_BYTES } from './item-import';

const WarehouseQuery = z.object({ warehouseId: z.uuid().optional() });
const CardQuery = z.object({ from: z.iso.date(), to: z.iso.date(), warehouseId: z.uuid().optional() });
const ValuationQuery = z.object({ date: z.iso.date(), warehouseId: z.uuid().optional() });
const CancelSchema = z.object({ date: z.iso.date().optional() });

@Controller('businesses/:businessId/inventory')
@UseGuards(BusinessGuard)
export class InventoryController {
  constructor(private readonly inv: InventoryService, private readonly importer: ItemImportService) {}

  @Get('warehouses')
  @RequirePermission('inventory.read')
  warehouses(@Ctx() ctx: BusinessContext) {
    return this.inv.listWarehouses(ctx);
  }

  @Post('warehouses')
  @RequirePermission('inventory.manage')
  createWarehouse(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(WarehouseSchema)) body: z.infer<typeof WarehouseSchema>) {
    return this.inv.createWarehouse(ctx, body);
  }

  @Patch('warehouses/:id')
  @RequirePermission('inventory.manage')
  updateWarehouse(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(WarehouseSchema.partial())) body: Partial<z.infer<typeof WarehouseSchema>>) {
    return this.inv.updateWarehouse(ctx, id, body);
  }

  @Get('items')
  @RequirePermission('inventory.read')
  items(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(WarehouseQuery)) q: z.infer<typeof WarehouseQuery>) {
    return this.inv.listItems(ctx, q.warehouseId);
  }

  /** Artikujt në Excel (edhe si shabllon për importin). */
  @Get('items/export.xlsx')
  @RequirePermission('inventory.read')
  async exportItems(@Ctx() ctx: BusinessContext, @Res() res: Response) {
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="artikujt.xlsx"');
    res.send(await this.importer.export(ctx));
  }

  /** multipart "file" (.xlsx/.csv); ?commit=1 ruan, përndryshe vetëm parashikimi i ndryshimeve. */
  @Post('items/import')
  @HttpCode(200)
  @RequirePermission('inventory.manage')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_BYTES, files: 1 } }))
  importItems(@Ctx() ctx: BusinessContext, @Query('commit') commit: string | undefined, @UploadedFile() file: { originalname: string; size: number; buffer: Buffer } | undefined) {
    return this.importer.run(ctx, file, commit === '1');
  }

  @Post('items')
  @RequirePermission('inventory.manage')
  createItem(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(ItemSchema)) body: z.infer<typeof ItemSchema>) {
    return this.inv.createItem(ctx, body);
  }

  @Patch('items/:id')
  @RequirePermission('inventory.manage')
  updateItem(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(ItemUpdateSchema)) body: z.infer<typeof ItemUpdateSchema>) {
    return this.inv.updateItem(ctx, id, body);
  }

  @Delete('items/:id')
  @HttpCode(204)
  @RequirePermission('inventory.manage')
  deleteItem(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.inv.deleteItem(ctx, id);
  }

  /** Receta (restorant) ose norma e prodhimit, me koston e sotme dhe marzhin. */
  @Get('items/:id/components')
  @RequirePermission('inventory.read')
  components(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.inv.components(ctx, id);
  }

  @Put('items/:id/components')
  @RequirePermission('inventory.manage')
  setComponents(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(ComponentsSchema)) body: z.infer<typeof ComponentsSchema>) {
    return this.inv.setComponents(ctx, id, body);
  }

  @Post('production')
  @RequirePermission('inventory.manage')
  produce(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(ProductionSchema)) body: z.infer<typeof ProductionSchema>) {
    return this.inv.produce(ctx, body);
  }

  @Get('items/:id/card')
  @RequirePermission('inventory.read')
  card(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(CardQuery)) q: z.infer<typeof CardQuery>) {
    return this.inv.itemCard(ctx, id, q.from, q.to, q.warehouseId);
  }

  @Get('valuation')
  @RequirePermission('inventory.read')
  valuation(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(ValuationQuery)) q: z.infer<typeof ValuationQuery>) {
    return this.inv.valuation(ctx, q.date, q.warehouseId);
  }

  @Get('documents')
  @RequirePermission('inventory.read')
  documents(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(DocumentQuery)) q: z.infer<typeof DocumentQuery>) {
    return this.inv.listDocuments(ctx, q);
  }

  @Post('documents')
  @RequirePermission('inventory.manage')
  createDocument(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(DocumentSchema)) body: DocumentInput) {
    return this.inv.createDocument(ctx, body);
  }

  @Get('documents/:id')
  @RequirePermission('inventory.read')
  document(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.inv.getDocument(ctx, id);
  }

  @Post('documents/:id/cancel')
  @RequirePermission('inventory.manage')
  cancel(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(CancelSchema)) body: z.infer<typeof CancelSchema>) {
    return this.inv.cancelDocument(ctx, id, body.date);
  }
}
