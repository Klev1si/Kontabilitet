import { describe, expect, it } from 'vitest';
import { readSale, salesPdf, salesTable, saleTemplate } from './sales-import';

describe('Importi i një fature shitjeje', () => {
  it('lexon copët veçmas nga pakot dhe kontrollon rabatet me TVSH', () => {
    const text = [
      '7/2026 1234 01.11.2026', 'Prodhuesi B.I. Dyqani Test', 'TV: 000000000 NUI: 123456789',
      'NUI: 987654321 Adresa', '1 1234567890123 Speca 3kg 2 copé 20 €5,00 €100,00',
      'Totali pa TVSH €100,00', 'Rabat -€5,00', 'Rabati për listim 6% -€5,70', 'TVSH 18% €16,07',
    ].join('\n');
    expect(salesPdf(text)).toMatchObject({
      customer: 'Dyqani Test', nui: '123456789', number: '7/2026', order: '1234', issueDate: '2026-11-01',
      total: '105.37', rebates: ['5.00', '5.70'],
      items: [{ barcode: '1234567890123', packs: '2', quantity: '20', discount: '10.70' }],
    });
    expect(() => salesPdf(text.replace('20 €', '21 €'))).toThrow('nuk përputhen');
    expect(() => salesPdf(text + '\nPër Pagesë €105,38')).toThrow('nuk përputhen');
  });

  it.each([
    ['', '18,00', '118.00', '0.00', []],
    ['Rabat -€5,00', '17,10', '112.10', '5.00', ['5.00']],
    ['Rabati për listim 6% -€6,00', '16,92', '110.92', '6.00', ['6.00']],
  ])('përdor vetëm rabatet që gjenden në dokument (%s)', (rebate, vat, total, discount, rebates) => {
    const text = ['1 1234567890123 Speca 3kg 2 copë 20 €5,00 €100,00',
      'Totali pa TVSH €100,00', rebate, 'TVSH 18% €' + vat].join('\n');
    expect(salesPdf(text)).toMatchObject({ total, rebates, items: [{ discount }] });
  });

  it('lexon modelin Excel të shkarkuar nga formulari', async () => {
    const buffer = await saleTemplate();
    const sale = await readSale({ originalname: 'shitje.xlsx', size: buffer.length, buffer, mimetype: 'application/octet-stream' });
    expect(sale.items).toMatchObject([{ description: 'Speca të konservuar', quantity: '5', unitPrice: '2.5', vatRate: '18' }]);
  });

  it('lexon vlera me presje dhe refuzon gjithë tabelën për një rresht të pavlefshëm', () => {
    const head = ['Kodi', 'Përshkrimi', 'Sasia', 'Çmimi pa TVSH', 'TVSH'];
    const row = ['A', 'Speca', '2,5', '1,20', '18%'];
    expect(salesTable([head, row])[0]).toMatchObject({ code: 'A', quantity: '2.5', unitPrice: '1.20' });
    expect(() => salesTable([head, row, ['B', 'Lakër', '0', '2', '18']])).toThrow('rreshtin 3');
    expect(() => salesTable([head, ['B', 'Lakër', '1', '2', '20']])).toThrow('rreshtin 2');
  });

  it('dallon blerësin nga shitësi, njësinë, zbritjen dhe normat në PDF', () => {
    const sale = salesPdf('Shitësi NUI: 987654321\nBLERËSI\nDyqani ABC\nNUI: 123456789\n1 Kastravec 4 copë 2,50 18% 10,00 11,80\n2 Speca 3 kg 1,00 10% 8% 2,70 2,92');
    expect(sale.nui).toBe('123456789');
    expect(sale.customer).toBe('Dyqani ABC');
    expect(sale.items).toMatchObject([{ quantity: '4', unitPrice: '2.50', vatRate: '18' },
      { description: 'Speca', unit: 'kg', discount: '10', vatRate: '8' }]);
    expect(sale.summary).toEqual([]);
  });
});
