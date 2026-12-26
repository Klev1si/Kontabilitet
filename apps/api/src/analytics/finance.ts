import { sql } from 'drizzle-orm';
import Decimal from 'decimal.js';
import type { Tx } from '../db/db.service';
import type { AnalyticsService } from './analytics.service';

const D=(n:Decimal.Value)=>new Decimal(n);
const sum=(xs:string[])=>xs.reduce((s,v)=>s.plus(v),D(0));
const fmt=(n:Decimal)=>n.toFixed(2);
type Category='revenue'|'expense';
type Account={id:string;code:string;name:string;type:Category;variable:boolean;version:number;amounts:string[]|null;actual:string[]};

export function distribute(value:string){
  const cents=D(value).times(100);
  const base=cents.divToInt(12);
  return Array.from({length:12},(_,i)=>fmt(base.plus(i<cents.mod(12).toNumber()?1:0).div(100)));
}

export function threshold(revenue:Decimal,variable:Decimal,fixed:Decimal){
  const contribution=revenue.minus(variable);
  const valid=revenue.gt(0)&&contribution.gt(0)&&fixed.gte(0);
  const target=valid?fixed.times(revenue).div(contribution).toDecimalPlaces(2,Decimal.ROUND_CEIL):null;
  return {revenue:fmt(revenue),fixed:fmt(fixed),variable:fmt(variable),
    rate:revenue.gt(0)?fmt(contribution.times(100).div(revenue)):null,
    target:target?fmt(target):null,safety:target?fmt(revenue.minus(target)):null};
}

export async function budget(tx:Tx,year:number,month:number){
  const raw=(await tx.execute<Account>(sql`
    with actual as (
      select a.id,extract(month from e.date)::int m,
        sum(case when a.type='revenue' then l.credit-l.debit else l.debit-l.credit end) amount
      from journal_entries e join journal_lines l on l.entry_id=e.id join accounts a on a.id=l.account_id
      left join journal_entries orig on orig.id=e.reversal_of
      where e.status='posted' and e.date>=make_date(${year},1,1) and e.date<make_date(${year}+1,1,1)
        and coalesce(orig.source,e.source)<>'closing' and a.type in ('revenue','expense') group by 1,2
    )
    select a.id,a.code,a.name,a.type,to_jsonb(b.amounts::text[]) amounts,coalesce(b.version,0) version,coalesce(b.variable,a.code='5100') variable,
      to_jsonb(array(select coalesce(v.amount,0)::text from generate_series(1,12) n left join actual v on v.id=a.id and v.m=n order by n)) actual
    from accounts a left join finance_budgets b on b.account_id=a.id and b.year=${year}
    where a.type in ('expense','revenue') and a.is_postable and
      (a.is_active or b.account_id is not null or exists(select 1 from actual where id=a.id)) order by a.code`)).rows;
  const period=(xs:string[])=>month?D(xs[month-1]):sum(xs);
  const rows=raw.map(({amounts,actual,...a})=>{
    const plan=amounts??distribute('0');
    const expected=period(plan),real=period(actual);
    return {...a,plan,annual:fmt(sum(plan)),expected:fmt(expected),actual:fmt(real),variance:fmt(real.minus(expected))};
  });
  function summary(key:'expected'|'actual'){
    const total=(type:Category,variable?:boolean)=>sum(rows.filter(a=>a.type===type &&
      (variable===undefined || (a.variable===variable&&a.code!=='5800'))).map(a=>a[key]));
    const revenue=total('revenue'),expense=total('expense');
    return {revenue:fmt(revenue),expense:fmt(expense),result:fmt(revenue.minus(expense)),
      point:threshold(revenue,total('expense',true),total('expense',false))};
  }
  return {rows,planned:summary('expected'),real:summary('actual')};
}

type Sale={id:string;name:string;revenue:string;cost:string;count:number};
function margins(rows:Sale[]){
  return rows.map(r=>{
    const profit=D(r.revenue).minus(r.cost);
    return {...r,margin:fmt(profit),marginPct:D(r.revenue).gt(0)?profit.times(100).div(r.revenue).toDecimalPlaces(1).toNumber():null};
  }).sort((a,b)=>D(b.margin).cmp(a.margin));
}
export async function profitability(tx:Tx,analytics:AnalyticsService,from:string,to:string){
  const products=(await analytics.items(tx,from,to)).all.sort((a,b)=>D(b.margin).cmp(a.margin));
  const customers=margins((await tx.execute<Sale>(sql`
    with docs as (
      select i.partner_id,i.id,i.subtotal revenue,false credit from invoices i
      where i.kind='sales' and i.status='issued' and i.issue_date between ${from} and ${to}
      union all select n.partner_id,n.id,-n.subtotal,true from credit_notes n
      where n.kind='sales' and n.status='issued' and n.issue_date between ${from} and ${to}
    ), costs as (
      select case when d.kind='sale' then d.invoice_id else d.credit_note_id end id,-sum(m.value) amount
      from stock_documents d join stock_movements m on m.document_id=d.id
      where d.kind in ('sale','sale_return') and d.status='posted' and m.date between ${from} and ${to} group by 1
    )
    select p.id,p.name,count(*) filter(where not d.credit)::int as count,sum(d.revenue)::text revenue,
      coalesce(sum(c.amount),0)::text as cost from docs d join partners p on p.id=d.partner_id
      left join costs c on c.id=d.id group by p.id`)).rows);
  const branches=await branchMargins(tx,from,to);
  return {products,customers,branches};
}

export async function branchMargins(tx:Tx,from:string,to:string,branch?:number){
  return margins((await tx.execute<Sale>(sql`
    with sales as (
      select coalesce((c.receipt_header->>'branchId')::int,d.branch_id) branch,c.id,c.type,
       case when c.type='sale' then c.total_no_tax else -c.total_no_tax end amount
      from fiscal_coupons c join fiscal_devices d on d.id=c.device_id left join fiscal_settings s on s.business_id=c.business_id
      where c.environment=coalesce(s.environment,'simulation') and c.date between ${from} and ${to}
    ), costs as (
      select d.coupon_id,-sum(m.value) amount from stock_documents d join stock_movements m on m.document_id=d.id
      where d.kind in ('pos','pos_return') and d.status='posted' and m.date between ${from} and ${to} group by 1
    )
    select s.branch::text id,coalesce(max(b.name),'Dega '||s.branch) as name,count(*) filter(where s.type='sale')::int as count,
      sum(s.amount)::text revenue,coalesce(sum(c.amount),0)::text cost from sales s left join business_branches b on b.number=s.branch
      left join costs c on c.coupon_id=s.id where (${branch??null}::int is null or s.branch=${branch??null}) group by s.branch`)).rows);
}

export async function overview(tx:Tx,analytics:AnalyticsService,from:string,to:string){
  const pnl=await analytics.pnl(tx,from,to);
  const pos=await analytics.position(tx,to);
  const expense=pnl.cogs.plus(pnl.opex).plus(pnl.tax);
  return {revenue:fmt(pnl.revenue),expense:fmt(expense),result:fmt(pnl.revenue.minus(expense)),
    cash:pos.cash,receivables:pos.receivables,payables:pos.payables};
}
export function combined(rows:Awaited<ReturnType<typeof overview>>[]){
  const keys=['revenue','expense','result','cash','receivables','payables'] as const;
  return Object.fromEntries(keys.map(k=>[k,fmt(sum(rows.map(r=>r[k])))]));
}
