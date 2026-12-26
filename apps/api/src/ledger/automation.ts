import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Tx } from '../db/db.service';

export function ensure(value:unknown,message:string):asserts value {
  if(!value) throw new BadRequestException(message);
}

export async function approvalEnabled(tx:Tx){
  return !!(await tx.execute(sql`select 1 from ledger_options where approval`)).rowCount;
}

export type DocumentKind='journal'|'invoice';
export async function documents(tx:Tx,kind:DocumentKind,filter:string){
  const journal=kind==='journal';
  const table=journal?sql`journal_entries`:sql`invoices`;
  const lines=journal?sql`journal_lines`:sql`invoice_lines`;
  const key=journal?sql`entry_id`:sql`invoice_id`;
  const date=journal?sql`d.date`:sql`d.issue_date`;
  const rows=(await tx.execute<{id:string;creator:string;day:string;body:string;approved:string|null}>(sql`
    select d.id,${journal?sql`d.created_by`:sql`coalesce((select user_id from audit_log where entity='invoice'
      and entity_id=d.id and action='update_draft' order by seq desc limit 1),d.created_by)`} creator,${date}::text as day,
    jsonb_build_object('header',to_jsonb(d),'lines',(select jsonb_agg(to_jsonb(l) order by line_no)
      from ${lines} l where l.${key}=d.id))::text body,r.version approved
    from ${table} d left join ledger_reviews r on r.document=d.id and r.kind=${kind}
    where d.status='draft' and ${filter.length===7?sql`to_char(${date},'YYYY-MM')=${filter}`:sql`d.id=${filter}`}
    order by ${date},d.id`)).rows;
  return rows.map(({body,approved,...row})=>{
    const version=createHash('sha256').update(body).digest('hex');
    const {header,lines}=JSON.parse(body);
    return {...row,kind,version,approved:version===approved,
      title:journal?header.description:[header.kind==='sales'?'Shitje':'Blerje',header.number,header.total+' €'].join(' '),
      lines:lines.map((l:Record<string,string>)=>({account:l.account_id,description:l.memo??l.description,
        value:journal?'D '+l.debit+' / K '+l.credit:l.quantity+' × '+l.unit_price+' · TVSH '+l.vat_rate+'%'}))};
  });
}

export async function requireApproval(tx:Tx,kind:DocumentKind,id:string){
  if(await approvalEnabled(tx)) ensure((await documents(tx,kind,id))[0]?.approved,
    'Kërko miratimin e një përdoruesi tjetër te Automatizimi për këtë version të draftit');
}

export async function pending(tx:Tx,year:number,month?:number){
  return (await tx.execute<{n:number}>(sql`select count(*)::int n from ledger_dues d join ledger_plans p on p.id=d.plan
    where p.active and d.entry_id is null and extract(year from due)=${year}
    ${month?sql`and extract(month from due)=${month}`:sql``}`)).rows[0].n;
}

export function monthDate(date:string,i:number){
  const [y,m,d]=date.split('-').map(Number);
  const end=new Date(Date.UTC(y,m+i,0));
  end.setUTCDate(Math.min(d,end.getUTCDate()));
  return end.toISOString().slice(0,10);
}
