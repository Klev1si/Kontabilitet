import { sql } from 'drizzle-orm';
import Decimal from 'decimal.js';
import type { Tx } from '../db/db.service';

export type SupplyLine={item:string;qty:string;name:string;code:string;unit:string};
export type Prices=Record<string,{price:string;vat:string}>;
export type Quantities=Record<string,string>;
type InvoiceLine={landed?:boolean;itemId:string|null;quantity:string;unitPrice:string;discountPercent:string;vatRate:string};
export type Bill={partnerId:string;warehouseId:string|null;lines:InvoiceLine[]};

export function sumReceived(rows:{quantities:Quantities}[]){
  const totals:Quantities={};
  for(const row of rows)for(const [item,qty] of Object.entries(row.quantities))
    totals[item]=new Decimal(totals[item]??0).add(qty).toFixed(3);
  return totals;
}

// A partial bill covers exactly its selected receipts, never the unreceived balance.
export function differences(lines:SupplyLine[],supplier:string,prices:Prices,warehouse:string,received:Quantities,bill:Bill){
  const errors:string[]=[];
  if(bill.partnerId!==supplier) errors.push('Furnitori ndryshon nga porosia.');
  if(bill.warehouseId!==warehouse) errors.push('Magazina ndryshon nga pranimi.');
  if(bill.lines.some(l=>!l.landed&&(!l.itemId||!received[l.itemId]))) errors.push('Fatura përmban rreshta jashtë pranimit.');
  for(const l of lines){
    if(!received[l.item])continue;
    const actual=bill.lines.filter(a=>a.itemId===l.item);
    const quantity=actual.reduce((sum,a)=>sum.plus(a.quantity),new Decimal(0));
    if(!quantity.eq(received[l.item]))errors.push(l.name+' · pranuar '+received[l.item]+', faturuar '+quantity.toString());
    if(actual.some(a=>!new Decimal(a.unitPrice).times(new Decimal(100).minus(a.discountPercent)).div(100).eq(prices[l.item].price)))
      errors.push(l.name+' · çmimi pas zbritjes ndryshon nga oferta.');
    if(actual.some(a=>!new Decimal(a.vatRate).eq(prices[l.item].vat)))errors.push(l.name+' · TVSH-ja ndryshon nga oferta.');
  }
  return errors;
}

export async function checkSupplyInvoice(tx:Tx,id:string,bill:Bill){
  const rows=(await tx.execute<{lines:SupplyLine[];supplier:string;prices:Prices;warehouse:string;quantities:Quantities}>(sql`
    select r.lines,o.supplier,o.prices,g.warehouse,g.quantities from supply_receipts g
    join supply_requests r on r.id=g.request_id join supply_offers o on o.id=r.chosen
    where g.invoice_id=${id} and not g.voided`)).rows;
  const first=rows[0];
  return first?differences(first.lines,first.supplier,first.prices,first.warehouse,sumReceived(rows),bill):[];
}
