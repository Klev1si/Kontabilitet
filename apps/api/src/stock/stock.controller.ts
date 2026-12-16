import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import {
  BalanceQuery, CancelDocumentSchema, CardQuery, ItemPatchSchema, ItemSchema, StockDocumentSchema, StockService, WarehouseSchema,
  type ItemInput, type StockDocumentInput, type WarehouseInput,
} from './stock.service';

const WarehousePatch = WarehouseSchema.partial();

@Controller('businesses/:businessId')
@UseGuards(BusinessGuard)
export class StockController {
  constructor(private readonly stock: StockService) {}

  @Get('items')
  @RequirePermission('inventory.read')
  items(@Ctx() ctx: BusinessContext) {
    return this.stock.listItems(ctx);
  }

  @Get('items/:id')
  @RequirePermission('inventory.read')
  item(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.stock.getItem(ctx, id);
  }

  @Post('items')
  @RequirePermission('inventory.manage')
  createItem(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(ItemSchema)) body: ItemInput) {
    return this.stock.createItem(ctx, body);
  }

  @Patch('items/:id')
  @RequirePermission('inventory.manage')
  updateItem(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(ItemPatchSchema)) body: Partial<ItemInput>) {
    return this.stock.updateItem(ctx, id, body);
  }

  @Get('items/:id/card')
  @RequirePermission('inventory.read')
  card(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(CardQuery)) q: z.infer<typeof CardQuery>) {
    return this.stock.card(ctx, id, q);
  }

  @Get('warehouses')
  @RequirePermission('inventory.read')
  warehouses(@Ctx() ctx: BusinessContext) {
    return this.stock.listWarehouses(ctx);
  }

  @Post('warehouses')
  @RequirePermission('inventory.manage')
  createWarehouse(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(WarehouseSchema)) body: WarehouseInput) {
    return this.stock.createWarehouse(ctx, body);
  }

  @Patch('warehouses/:id')
  @RequirePermission('inventory.manage')
  updateWarehouse(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(WarehousePatch)) body: Partial<WarehouseInput>) {
    return this.stock.updateWarehouse(ctx, id, body);
  }

  @Get('stock/balances')
  @RequirePermission('inventory.read')
  balances(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(BalanceQuery)) q: z.infer<typeof BalanceQuery>) {
    return this.stock.balances(ctx, q);
  }

  @Get('stock/documents')
  @RequirePermission('inventory.read')
  documents(@Ctx() ctx: BusinessContext) {
    return this.stock.listDocuments(ctx);
  }

  @Get('stock/documents/:id')
  @RequirePermission('inventory.read')
  document(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.stock.getDocument(ctx, id);
  }

  @Post('stock/documents')
  @RequirePermission('inventory.manage')
  createDocument(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(StockDocumentSchema)) body: StockDocumentInput) {
    return this.stock.createDocument(ctx, body);
  }

  @Post('stock/documents/:id/cancel')
  @HttpCode(200)
  @RequirePermission('inventory.manage')
  cancelDocument(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(CancelDocumentSchema)) body: z.infer<typeof CancelDocumentSchema>) {
    return this.stock.cancelDocument(ctx, id, body);
  }
}
