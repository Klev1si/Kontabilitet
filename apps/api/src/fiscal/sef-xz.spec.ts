import {describe,it,expect} from 'vitest';
import {reports,sealDay} from './sef-xz';

const run=(started:string,prefix:string)=>({
  software:'Klemora',version:'1',started,
  receipts:(['cash','return','card','cancel','mixed','partial'] as const).map((step,i)=>({
    coupon:prefix+i,step,reference:'0',transaction:'18446744073709551'+prefix+i,at:started,
  })),
});
describe('Raportet personale SEF',()=>{
  const a=run('2025-01-01T23:10:00Z','11'),b=run('2025-01-02T19:00:00Z','12');
  it('mbledh dy seri të ditës sipas orës së Kosovës dhe ruan shenjat e kthimeve',()=>{
    const x=reports([a,b]);
    expect(x.days).toHaveLength(1);
    expect(x.days[0]).toMatchObject({day:'2025-01-02',total:{count:12,net:380,vat:14,discount:20}});
    expect(x.series[0].total).toEqual({count:6,sales:500,returns:290,cancellations:20,net:190,vat:7,discount:10});
    expect(x.series[0].payments.card.net).toBe(0);
    expect(x.series[0].payments.cash.net).toBe(190);
    expect(x.series[0].tax.map(t=>[t.base,t.vat])).toEqual([[100,0],[83,7],[0,0]]);
  });
  it('ndan sipas lëshimit edhe kur kthimi ndodh ditën tjetër',()=>{
    const r=run('2025-07-01T22:00:01Z','13');
    const first={...r.receipts[0],issued:'2025-07-01T21:59:59Z'};
    const x=reports([{...r,receipts:[first,r.receipts[1]]}]);
    expect(x.days.map(d=>d.total.net)).toEqual([-190,190]);
  });
  it('ndalon Z për transaksione të paqarta, ditë bosh ose dublikime',()=>{
    for(const status of ['pending','unknown'])expect(()=>sealDay({runs:[a],last:{status}},'2025-01-02')).toThrow();
    expect(()=>sealDay({runs:[a]},'2025-01-03')).toThrow();
    expect(()=>sealDay({runs:[a,a]},'2025-01-02')).toThrow();
  });
});
