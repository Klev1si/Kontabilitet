export type DailyCoupon={number:string;transaction:string|null;cents:string;status:string};

// IDs remain text, including transaction numbers above Number.MAX_SAFE_INTEGER.
export function compareDay(rows:DailyCoupon[],input:string){
  const unmatched=new Map(rows.map(r=>[r.number,r]));
  const issues:string[]=[];
  const seen=new Set<string>();
  const numbers=new Set<string>();
  let net=BigInt(0);
  for(const [index,line] of input.trim().split(/\r?\n/).entries()){
    const match=/^(\d+)[;\t]([0-9]{1,20})[;\t](-?)(\d{1,16})[.,](\d{2})$/.exec(line.trim());
    if(!match){issues.push('L'+(index+1));continue}
    const [,number,transaction,sign,whole,fraction]=match;
    const amount=BigInt(sign+whole+fraction);
    net+=amount;
    const local=unmatched.get(number);
    if(!local || numbers.has(number) || seen.has(transaction) || local.status!=='sent' ||
      local.transaction!==transaction || local.cents!==String(amount)) issues.push('#'+number);
    unmatched.delete(number);
    seen.add(transaction);
    numbers.add(number);
  }
  for(const key of unmatched.keys()) issues.push('#'+key);
  const abs=(net<BigInt(0)?-net:net).toString().padStart(3,'0');
  return {issues,net:(net<BigInt(0)?'-':'')+abs.slice(0,-2)+'.'+abs.slice(-2)};
}
