import test from 'node:test';
import assert from 'node:assert/strict';
import {compareDay} from './lib/sef-compare.ts';
const rows=[{number:'1',transaction:'18446744073709551615',cents:'750',status:'sent'},
  {number:'2',transaction:'2',cents:'-100',status:'sent'}];
const first='1;18446744073709551615;7,50';
test('exact transactions and signed net',()=>{
  assert.deepEqual(compareDay(rows,first+'\n2;2;-1.00'),{net:'6.50',issues:[]});
});
test('reject missing, duplicate, extra, rounded, pending and malformed records',()=>{
  for(const input of [first,first+'\n'+first,first+'\n2;2;1.00',first+'\n2;2;-1.00\n3;3;1.00',
    first.replace('615','614')+'\n2;2;-1.00',first+'\n2;2;NaN','']) assert.ok(compareDay(rows,input).issues.length);
  assert.ok(compareDay([{...rows[0],status:'pending'}],first).issues.length);
});
