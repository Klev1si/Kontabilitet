import { describe, expect, it } from 'vitest';
import { readSale, salesPdf, salesTable, saleTemplate } from './sales-import';

describe('Importi i një fature shitjeje', () => {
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
