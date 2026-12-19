/**
 * Kodimi Protobuf (proto3) i mesazheve të ATK-së, pa varësi të jashtme.
 *
 * Skema zyrtare: https://github.com/fiskalizimi/pos-golang (models.proto, paketa `atk`).
 * Kopja e saj është te `models.proto` në këtë dosje. Rregullat e proto3 që zbatohen këtu:
 * fushat me vlerën parazgjedhur (0, "", 0.0) nuk shkruhen; fushat shkruhen sipas numrit të tyre.
 */

export enum CouponType {
  Sale = 1,
  Cancel = 2,
  Return = 3,
}

export enum PaymentType {
  Cash = 1,
  CreditCard = 2,
  Voucher = 3,
  Cheque = 4,
  CryptoCurrency = 5,
  Other = 6,
}

/** Shkronjat e normave të TVSH-së sipas ATK-së: A e liruar, C 0%, D 8%, E 18%. */
export type TaxLetter = 'A' | 'C' | 'D' | 'E';

export type CouponItem = {
  Name: string;
  /** Çmimi për njësi në 0.0001 € */
  Price: bigint;
  Unit: string;
  Quantity: number;
  /** Totali i rreshtit në 0.0001 € */
  Total: bigint;
  TaxRate: TaxLetter;
  Type: string;
};

export type Payment = { Type: PaymentType; Amount: bigint };
/** Shumat në cent (0.01 €) */
export type TaxGroup = { TaxRate: TaxLetter; TotalForTax: bigint; TotalTax: bigint };

export type PosCoupon = {
  BusinessId: bigint;
  CouponId: bigint;
  BranchId: bigint;
  Location: string;
  OperatorId: string;
  PosId: bigint;
  ApplicationId: bigint;
  VerificationNo: string;
  Type: CouponType;
  /** Koha Unix në sekonda */
  Time: bigint;
  Items: CouponItem[];
  Payments: Payment[];
  Total: bigint;
  TaxGroups: TaxGroup[];
  TotalTax: bigint;
  TotalNoTax: bigint;
  ReferenceNo: bigint;
  TransactionNo?: bigint;
  TotalDiscount: bigint;
};

export type CitizenCoupon = {
  BusinessId: bigint;
  CouponId: bigint;
  BranchId: bigint;
  PosId: bigint;
  VerificationNo: string;
  Type: CouponType;
  Time: bigint;
  Total: bigint;
  TaxGroups: TaxGroup[];
  TotalTax: bigint;
  TotalNoTax: bigint;
};

// ---------- Shkrimi ----------

class Writer {
  private chunks: Buffer[] = [];

  private varint(v: bigint) {
    // int64 negativ kodohet si komplement i dyshit në 64 bit (10 bajt).
    let n = v < 0n ? (1n << 64n) + v : v;
    const out: number[] = [];
    while (n > 0x7fn) {
      out.push(Number((n & 0x7fn) | 0x80n));
      n >>= 7n;
    }
    out.push(Number(n));
    this.chunks.push(Buffer.from(out));
  }

  private tag(field: number, wire: number) {
    this.varint(BigInt((field << 3) | wire));
  }

  int(field: number, v: bigint | number | undefined) {
    const b = BigInt(v ?? 0);
    if (b === 0n) return;
    this.tag(field, 0);
    this.varint(b);
  }

  string(field: number, v: string | undefined) {
    if (!v) return;
    this.bytes(field, Buffer.from(v, 'utf8'));
  }

  float(field: number, v: number | undefined) {
    if (!v) return;
    this.tag(field, 5);
    const b = Buffer.alloc(4);
    b.writeFloatLE(v);
    this.chunks.push(b);
  }

  bytes(field: number, b: Buffer) {
    this.tag(field, 2);
    this.varint(BigInt(b.length));
    this.chunks.push(b);
  }

  message(field: number, b: Buffer) {
    this.bytes(field, b);
  }

  finish() {
    return Buffer.concat(this.chunks);
  }
}

function encodeTaxGroup(g: TaxGroup) {
  const w = new Writer();
  w.string(1, g.TaxRate);
  w.int(2, g.TotalForTax);
  w.int(3, g.TotalTax);
  return w.finish();
}

function encodeItem(i: CouponItem) {
  const w = new Writer();
  w.string(1, i.Name);
  w.int(2, i.Price);
  w.string(3, i.Unit);
  w.float(4, i.Quantity);
  w.int(5, i.Total);
  w.string(6, i.TaxRate);
  w.string(7, i.Type);
  return w.finish();
}

function encodePayment(p: Payment) {
  const w = new Writer();
  w.int(1, p.Type);
  w.int(2, p.Amount);
  return w.finish();
}

export function encodePosCoupon(c: PosCoupon): Buffer {
  const w = new Writer();
  w.int(1, c.BusinessId);
  w.int(2, c.CouponId);
  w.int(3, c.BranchId);
  w.string(4, c.Location);
  w.string(5, c.OperatorId);
  w.int(6, c.PosId);
  w.int(7, c.ApplicationId);
  w.string(8, c.VerificationNo);
  w.int(9, c.Type);
  w.int(10, c.Time);
  for (const i of c.Items) w.message(11, encodeItem(i));
  for (const p of c.Payments) w.message(12, encodePayment(p));
  w.int(13, c.Total);
  for (const g of c.TaxGroups) w.message(14, encodeTaxGroup(g));
  w.int(15, c.TotalTax);
  w.int(16, c.TotalNoTax);
  w.int(17, c.ReferenceNo);
  w.int(18, c.TransactionNo);
  w.int(19, c.TotalDiscount);
  return w.finish();
}

export function encodeCitizenCoupon(c: CitizenCoupon): Buffer {
  const w = new Writer();
  w.int(1, c.BusinessId);
  w.int(2, c.CouponId);
  w.int(3, c.BranchId);
  w.int(4, c.PosId);
  w.string(5, c.VerificationNo);
  w.int(6, c.Type);
  w.int(7, c.Time);
  w.int(8, c.Total);
  for (const g of c.TaxGroups) w.message(9, encodeTaxGroup(g));
  w.int(10, c.TotalTax);
  w.int(11, c.TotalNoTax);
  return w.finish();
}

// ---------- Leximi (për teste dhe për simuluesin e ATK-së) ----------

type Field = { no: number; wire: number; int?: bigint; bytes?: Buffer; float?: number };

function readFields(buf: Buffer): Field[] {
  const out: Field[] = [];
  let pos = 0;
  const varint = () => {
    let r = 0n;
    let shift = 0n;
    for (;;) {
      if (pos >= buf.length) throw new Error('Protobuf i cunguar');
      const b = buf[pos++];
      r |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) return r;
      shift += 7n;
    }
  };
  while (pos < buf.length) {
    const key = Number(varint());
    const no = key >> 3;
    const wire = key & 7;
    if (wire === 0) {
      let v = varint();
      if (v >= 1n << 63n) v -= 1n << 64n;
      out.push({ no, wire, int: v });
    } else if (wire === 2) {
      const len = Number(varint());
      out.push({ no, wire, bytes: buf.subarray(pos, pos + len) });
      pos += len;
    } else if (wire === 5) {
      out.push({ no, wire, float: buf.readFloatLE(pos) });
      pos += 4;
    } else if (wire === 1) {
      out.push({ no, wire, int: buf.readBigInt64LE(pos) });
      pos += 8;
    } else {
      throw new Error(`Lloj teli i panjohur ${wire}`);
    }
  }
  return out;
}

const str = (f?: Field) => (f?.bytes ? f.bytes.toString('utf8') : '');
const int = (f?: Field) => f?.int ?? 0n;

function decodeTaxGroup(b: Buffer): TaxGroup {
  const f = readFields(b);
  const g = (n: number) => f.find((x) => x.no === n);
  return { TaxRate: str(g(1)) as TaxLetter, TotalForTax: int(g(2)), TotalTax: int(g(3)) };
}

export function decodePosCoupon(buf: Buffer): PosCoupon {
  const f = readFields(buf);
  const g = (n: number) => f.find((x) => x.no === n);
  const all = (n: number) => f.filter((x) => x.no === n);
  return {
    BusinessId: int(g(1)), CouponId: int(g(2)), BranchId: int(g(3)), Location: str(g(4)), OperatorId: str(g(5)),
    PosId: int(g(6)), ApplicationId: int(g(7)), VerificationNo: str(g(8)), Type: Number(int(g(9))) as CouponType,
    Time: int(g(10)),
    Items: all(11).map((x) => {
      const i = readFields(x.bytes!);
      const h = (n: number) => i.find((y) => y.no === n);
      return {
        Name: str(h(1)), Price: int(h(2)), Unit: str(h(3)), Quantity: h(4)?.float ?? 0, Total: int(h(5)),
        TaxRate: str(h(6)) as TaxLetter, Type: str(h(7)),
      };
    }),
    Payments: all(12).map((x) => {
      const p = readFields(x.bytes!);
      return { Type: Number(int(p.find((y) => y.no === 1))) as PaymentType, Amount: int(p.find((y) => y.no === 2)) };
    }),
    Total: int(g(13)), TaxGroups: all(14).map((x) => decodeTaxGroup(x.bytes!)), TotalTax: int(g(15)), TotalNoTax: int(g(16)),
    ReferenceNo: int(g(17)), TransactionNo: int(g(18)), TotalDiscount: int(g(19)),
  };
}

export function decodeCitizenCoupon(buf: Buffer): CitizenCoupon {
  const f = readFields(buf);
  const g = (n: number) => f.find((x) => x.no === n);
  return {
    BusinessId: int(g(1)), CouponId: int(g(2)), BranchId: int(g(3)), PosId: int(g(4)), VerificationNo: str(g(5)),
    Type: Number(int(g(6))) as CouponType, Time: int(g(7)), Total: int(g(8)),
    TaxGroups: f.filter((x) => x.no === 9).map((x) => decodeTaxGroup(x.bytes!)), TotalTax: int(g(10)), TotalNoTax: int(g(11)),
  };
}
