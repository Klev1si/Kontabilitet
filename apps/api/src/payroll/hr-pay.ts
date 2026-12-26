import { BadRequestException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { sql } from 'drizzle-orm';
import type { Tx } from '../db/db.service';
import { computeLine, ruleFor } from './payroll-rules';

export function lockHr(tx: Tx) {
  return tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(app_current_business()::text, 90))`);
}

type Change = { employee_id:string; id:string; kind:string; label:string; amount:string; hours:string|null; rate:string|null };
export async function monthly(tx: Tx, period: string) {
  const profiles = (await tx.execute<{employee_id:string; employee_extra:string; employer_extra:string}>(
    sql`select employee_id, employee_extra, employer_extra from hr_profiles`)).rows;
  const rows = (await tx.execute<Change>(sql`select employee_id,id,kind,label,amount,hours,rate
    from hr_adjustments where period=${period} and not voided order by id`)).rows;
  return (employee: {id:string; iban:string|null; primaryEmployer:boolean}, base:string, rule:ReturnType<typeof ruleFor>) => {
    const p = profiles.find(r=>r.employee_id===employee.id);
    const employeeExtra = Number(p?.employee_extra ?? 0);
    const employerExtra = Number(p?.employer_extra ?? 0);
    const changes = rows.filter(r=>r.employee_id===employee.id);
    const sum = (...kinds:string[]) => changes.reduce((n,c)=>kinds.includes(c.kind)?n.plus(c.amount):n,new Decimal(0));
    const gross = new Decimal(base).plus(sum('bonus','overtime')).toFixed(2);
    const line = computeLine(gross,employee.primaryEmployer,{
      ...rule, pensionEmployee:new Decimal(rule.pensionEmployee).plus(employeeExtra).toNumber(),
      pensionEmployer:new Decimal(rule.pensionEmployer).plus(employerExtra).toNumber(),
    });
    const transfer = new Decimal(line.net).minus(sum('advance','deduction'));
    if (transfer.lt(0)) throw new BadRequestException('Avanset dhe ndalesat tejkalojnë pagën neto');
    return {...line, hrDetail:{base, changes, employeeExtra, employerExtra, iban:employee.iban, transfer:transfer.toFixed(2)}};
  };
}
export type Detail = ReturnType<Awaited<ReturnType<typeof monthly>>>;
export function transfers(lines:{net:string;hrDetail:Detail['hrDetail']|null}[]) {
  return lines.reduce((s,l)=>s.plus(l.hrDetail?.transfer ?? l.net),new Decimal(0)).toFixed(2);
}
