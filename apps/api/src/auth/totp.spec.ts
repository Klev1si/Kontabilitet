import { describe, expect, it } from 'vitest';
import {
  base32Decode, base32Encode, hashRecoveryCode, looksLikeRecoveryCode, newRecoveryCodes, newTotpSecret, openSecret, otpauthUri, sealSecret,
  totpCode, verifyTotp,
} from './totp';

// Sekreti i shembullit të RFC 6238 ("12345678901234567890"), me 6 shifra.
const RFC = base32Encode(Buffer.from('12345678901234567890'));

describe('TOTP (RFC 6238)', () => {
  it('jep kodet e shembujve zyrtarë', () => {
    expect(RFC).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(totpCode(RFC, Math.floor(59 / 30))).toBe('287082');
    expect(totpCode(RFC, Math.floor(1111111109 / 30))).toBe('081804');
    expect(totpCode(RFC, Math.floor(1234567890 / 30))).toBe('005924');
    expect(totpCode(RFC, Math.floor(2000000000 / 30))).toBe('279037');
  });

  it('base32 kthehet njësoj', () => {
    const s = newTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Encode(base32Decode(s))).toBe(s);
  });

  it('pranon hapin para dhe pas, jo më larg; i njëjti kod s\'pranohet dy herë', () => {
    const now = 1_800_000_000_000;
    const step = Math.floor(now / 30000);
    expect(verifyTotp(RFC, totpCode(RFC, step), null, now)).toBe(step);
    expect(verifyTotp(RFC, totpCode(RFC, step - 1), null, now)).toBe(step - 1);
    expect(verifyTotp(RFC, totpCode(RFC, step + 1), null, now)).toBe(step + 1);
    expect(verifyTotp(RFC, totpCode(RFC, step - 2), null, now)).toBeNull();
    expect(verifyTotp(RFC, totpCode(RFC, step), step, now)).toBeNull();
    expect(verifyTotp(RFC, '12345', null, now)).toBeNull();
    expect(verifyTotp(RFC, ` ${totpCode(RFC, step).slice(0, 3)} ${totpCode(RFC, step).slice(3)} `, null, now)).toBe(step);
  });

  it('URI për aplikacionin dhe sekreti i enkriptuar', () => {
    expect(otpauthUri('ABC', 'a@b.ks')).toBe('otpauth://totp/Kontabilist%3Aa%40b.ks?secret=ABC&issuer=Kontabilist&algorithm=SHA1&digits=6&period=30');
    const sealed = sealSecret(RFC);
    expect(sealed).toMatch(/^t1:/);
    expect(sealed).not.toContain(RFC);
    expect(openSecret(sealed)).toBe(RFC);
  });

  it('kodet rezervë: 10 të ndryshme, hash pa varësi nga shkronjat e mëdha dhe viza', () => {
    const codes = newRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) {
      expect(c).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
      expect(looksLikeRecoveryCode(c)).toBe(true);
    }
    expect(hashRecoveryCode(codes[0])).toBe(hashRecoveryCode(codes[0].toUpperCase().replace('-', ' ')));
    expect(looksLikeRecoveryCode('123456')).toBe(false);
  });
});
