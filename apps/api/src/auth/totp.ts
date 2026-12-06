import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Verifikimi me dy hapa me kode TOTP (RFC 6238): SHA-1, 6 shifra, 30 sekonda,
 * si e presin Google Authenticator, Microsoft Authenticator, 1Password etj.
 */
export const TOTP_PERIOD = 30;
const DIGITS = 6;
/** Pranohet edhe kodi i hapit para dhe pas, për ora që nuk janë krejt të sakta */
const WINDOW = 1;

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string) {
  const clean = s.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('Sekret i pavlefshëm');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Sekret i ri 160-bitësh, në base32 */
export const newTotpSecret = () => base32Encode(randomBytes(20));

export const totpStep = (nowMs = Date.now()) => Math.floor(nowMs / 1000 / TOTP_PERIOD);

export function totpCode(secret: string, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const off = h[h.length - 1] & 15;
  const n = (h.readUInt32BE(off) & 0x7fffffff) % 10 ** DIGITS;
  return String(n).padStart(DIGITS, '0');
}

/**
 * Kthen hapin e kodit nëse është i saktë dhe më i ri se `lastStep` (i njëjti kod nuk pranohet dy herë),
 * përndryshe null.
 */
export function verifyTotp(secret: string, code: string, lastStep: number | null, nowMs = Date.now()): number | null {
  const c = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const now = totpStep(nowMs);
  for (let d = -WINDOW; d <= WINDOW; d++) {
    const step = now + d;
    if (lastStep != null && step <= lastStep) continue;
    if (timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(c))) return step;
  }
  return null;
}

export function otpauthUri(secret: string, account: string, issuer = 'Kontabilist') {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${TOTP_PERIOD}`;
}

// ---------- Kodet rezervë ----------

const RC_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** 10 kode si `k7m2-p9xq` (rreth 49 bit secili) */
export function newRecoveryCodes(n = 10) {
  return Array.from({ length: n }, () => {
    const b = randomBytes(10);
    const chars = Array.from(b, (x) => RC_ALPHABET[x % RC_ALPHABET.length]).join('');
    return `${chars.slice(0, 5)}-${chars.slice(5)}`;
  });
}

export const normalizeRecoveryCode = (code: string) => code.toLowerCase().replace(/[^a-z0-9]/g, '');
export const hashRecoveryCode = (code: string) => createHash('sha256').update(`kontabilist-rc:${normalizeRecoveryCode(code)}`).digest('hex');
export const looksLikeRecoveryCode = (code: string) => normalizeRecoveryCode(code).length === 10 && !/^\d+$/.test(code.trim());

// ---------- Ruajtja e sekretit ----------

function key() {
  const secret = process.env.TWO_FACTOR_SECRET ?? process.env.JWT_SECRET;
  if (!secret) throw new Error('Mungon JWT_SECRET');
  return createHash('sha256').update(`kontabilist-2fa:${secret}`).digest();
}

export function sealSecret(secret: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(secret, 'utf8'), c.final()]);
  return ['t1', iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
}

export function openSecret(stored: string) {
  const [v, iv, tag, enc] = stored.split(':');
  if (v !== 't1') throw new Error('Format i panjohur i sekretit');
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(enc, 'base64')), d.final()]).toString('utf8');
}
