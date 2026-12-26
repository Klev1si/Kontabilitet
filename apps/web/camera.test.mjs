import test from 'node:test';
import assert from 'node:assert/strict';
import { createScanner } from './app/b/[businessId]/fiscal/camera-reader.ts';
import { findItem, gtinValid } from './lib/barcode.ts';

// Render an EAN-13 to RGBA so the test exercises ZXing without a webcam.
function frame(code) {
  const left = ['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
  const parity = ['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];
  const invert = bits => bits.replace(/[01]/g, bit => bit === '0' ? '1' : '0');
  let bits = '';
  if (code) {
    assert.ok(gtinValid(code));
    bits = '101';
    for (let i = 1; i <= 6; i++) {
      const pattern = left[code[i]];
      bits += parity[code[0]][i-1] === 'L' ? pattern : invert([...pattern].reverse().join(''));
    }
    bits += '01010';
    for (const digit of code.slice(7)) bits += invert(left[digit]);
    bits += '101';
  }
  const width = 480, height = 80;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let i = 0; i < width * height; i++) {
    if (bits[Math.floor((i % width - 48) / 4)] === '1') data.fill(0, i*4, i*4+3);
  }
  return { data, width, height };
}

test('stable reads, loss of focus, intentional repeat and next product', () => {
  const scanner = createScanner();
  const a = frame('4006381333931');
  const b = frame('5901234123457');
  const read = frames => frames.map(f => scanner.read(f)).filter(Boolean);
  assert.deepEqual(read([a, frame(), a]), []);
  assert.deepEqual(read([a, a, frame(), a, a]), ['4006381333931']);
  scanner.rearm();
  assert.deepEqual(read([a, a, b, b, a, a]), ['4006381333931', '5901234123457', '4006381333931']);
});

test('camera uses exact codes, UPC aliases and scale weights without interpreting search syntax', () => {
  const item = { id: '1', barcode: '036000291452', code: '00123', name: 'Produkt', salePrice: '3' };
  const scan = code => findItem([item], code, 'camera');
  assert.equal(scan('0036000291452').item, item);
  assert.equal(scan('00123').quantity, '1');
  assert.ok(scan('Produ').error);
  assert.ok(scan('3*00123').error);
  assert.equal(findItem([item], '3*00123').quantity, '3');
  const label = Array.from({length:10}, (_, digit) => '210012301250' + digit).find(gtinValid);
  const reader = createScanner();
  const image = frame(label);
  reader.read(image);
  assert.deepEqual(scan(reader.read(image)), { item, quantity: '1.25', weighed: true });
});

test('alternative units convert to base quantity on scanner and camera',()=>{
  const item={id:'x',name:'Ujë',unit:'copë',code:'U1',barcode:'100',salePrice:'1',packs:[{label:'Pako',factor:'6.000',barcode:'999'}]};
  assert.equal(findItem([item],'999','camera').quantity,'6');
  assert.equal(findItem([item],'3*999').quantity,'18');
  assert.equal(findItem([item],'100').quantity,'1');
});
