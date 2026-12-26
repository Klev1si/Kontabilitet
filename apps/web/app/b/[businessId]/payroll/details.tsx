import type {PayrollLine} from '@/lib/payroll';
import {eur} from '@/lib/api';
const labels:Record<string,string>={bonus:'Bonus',overtime:'Orë shtesë',advance:'Avans',deduction:'Ndalesë'};
export function Details({line}:{line?:PayrollLine}){
  const d=line?.hrDetail;
  if(!line||!d||(!d.changes.length&&!d.employeeExtra&&!d.employerExtra))return null;
  return <div className="mt-1 whitespace-normal text-xs text-slate-600">
    Baza {eur(d.base)} € · Bruto {eur(line.gross)} €
    {d.changes.map(c=><div key={c.id}>{labels[c.kind]} · {c.label} {eur(c.amount)} €</div>)}
    {!!(d.employeeExtra||d.employerExtra)&&<div>Pension shtesë · punonjësi {d.employeeExtra}% · punëdhënësi {d.employerExtra}%</div>}
    <strong>Transferi {eur(d.transfer)} €</strong>
  </div>;
}
