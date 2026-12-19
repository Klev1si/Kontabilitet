/**
 * Kriptografia e fiskalizimit sipas specifikave të ATK-së:
 * - çdo pajisje (POS/SEF) ka çiftin e vet të çelësave ECDSA P-256;
 * - nënshkrimi: SHA-256 mbi tekstin Base64 të Protobuf-it, nënshkrim ASN.1 (DER), pastaj Base64;
 * - QR: `<Base64 i CitizenCoupon>|<nënshkrimi Base64>`;
 * - onboarding: CSR (PEM) me C=RKS, O=NUI, OU=PosId, L=BranchId, CN=emri i biznesit.
 *
 * Çelësi privat ruhet në bazë vetëm i enkriptuar (AES-256-GCM me FISCAL_KEY_SECRET) dhe nuk eksportohet kurrë.
 */
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify, X509Certificate } from 'node:crypto';

export function generateDeviceKey() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return privateKey.export({ type: 'sec1', format: 'pem' }).toString();
}

/** Nënshkruan tekstin (Base64 i Protobuf-it) dhe kthen nënshkrimin DER të koduar në Base64. */
export function signBase64Payload(payloadBase64: string, privateKeyPem: string) {
  const sig = sign('sha256', Buffer.from(payloadBase64, 'utf8'), { key: createPrivateKey(privateKeyPem), dsaEncoding: 'der' });
  return sig.toString('base64');
}

export function verifyBase64Payload(payloadBase64: string, signatureBase64: string, publicKeyOrCertPem: string) {
  const key = publicKeyOrCertPem.includes('CERTIFICATE') ? new X509Certificate(publicKeyOrCertPem).publicKey : createPublicKey(publicKeyOrCertPem);
  return verify('sha256', Buffer.from(payloadBase64, 'utf8'), { key, dsaEncoding: 'der' }, Buffer.from(signatureBase64, 'base64'));
}

export function qrCodeString(citizenProto: Buffer, privateKeyPem: string) {
  const b64 = citizenProto.toString('base64');
  return `${b64}|${signBase64Payload(b64, privateKeyPem)}`;
}

// ---------- CSR (PKCS#10) pa varësi të jashtme ----------

function len(n: number) {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
const tlv = (tag: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), len(body.length), body]);
};
const seq = (...p: Buffer[]) => tlv(0x30, ...p);
const set = (...p: Buffer[]) => tlv(0x31, ...p);

function oid(dotted: string) {
  const parts = dotted.split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (const p of parts.slice(2)) {
    const stack = [p & 0x7f];
    let v = p >> 7;
    while (v > 0) {
      stack.unshift((v & 0x7f) | 0x80);
      v >>= 7;
    }
    out.push(...stack);
  }
  return tlv(0x06, Buffer.from(out));
}

const PRINTABLE = /^[A-Za-z0-9 '()+,\-./:=?]*$/;
const text = (v: string) => (PRINTABLE.test(v) ? tlv(0x13, Buffer.from(v, 'ascii')) : tlv(0x0c, Buffer.from(v, 'utf8')));
const rdn = (o: string, v: string) => set(seq(oid(o), text(v)));

export type CsrSubject = { nui: string; posId: string; branchId: string; businessName: string };

/** CSR në PEM, i nënshkruar me çelësin e pajisjes; renditja e emrit si te shembulli zyrtar në Go. */
export function createCsr(privateKeyPem: string, s: CsrSubject) {
  const key = createPrivateKey(privateKeyPem);
  const spki = createPublicKey(key).export({ type: 'spki', format: 'der' });
  const name = seq(
    rdn('2.5.4.6', 'RKS'), // C
    rdn('2.5.4.7', s.branchId), // L
    rdn('2.5.4.10', s.nui), // O
    rdn('2.5.4.11', s.posId), // OU
    rdn('2.5.4.3', s.businessName), // CN
  );
  const info = seq(tlv(0x02, Buffer.from([0])), name, spki, Buffer.from([0xa0, 0x00]));
  const signature = sign('sha256', info, { key, dsaEncoding: 'der' });
  const der = seq(info, seq(oid('1.2.840.10045.4.3.2')), tlv(0x03, Buffer.from([0]), signature));
  const b64 = der.toString('base64').match(/.{1,64}/g)!.join('\n');
  return `-----BEGIN CERTIFICATE REQUEST-----\n${b64}\n-----END CERTIFICATE REQUEST-----\n`;
}

/** Kontrollon që certifikata e kthyer nga ATK i përket çelësit të pajisjes. */
export function certificateMatchesKey(certPem: string, privateKeyPem: string) {
  const certKey = new X509Certificate(certPem).publicKey.export({ type: 'spki', format: 'der' });
  const own = createPublicKey(createPrivateKey(privateKeyPem)).export({ type: 'spki', format: 'der' });
  return certKey.equals(own);
}

// ---------- Ruajtja e çelësit privat ----------

function masterKey(secret = process.env.FISCAL_KEY_SECRET) {
  if (!secret || secret.length < 32) throw new Error('FISCAL_KEY_SECRET mungon ose është më i shkurtër se 32 karaktere');
  return createHash('sha256').update(secret).digest();
}

export function encryptSecret(plain: string, secret?: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', masterKey(secret), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
}

export function decryptSecret(stored: string, secret?: string) {
  const [v, iv, tag, enc] = stored.split(':');
  if (v !== 'v1') throw new Error('Format i panjohur i çelësit të ruajtur');
  const d = createDecipheriv('aes-256-gcm', masterKey(secret), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(enc, 'base64')), d.final()]).toString('utf8');
}

/** Numri i verifikimit: 16 karaktere A-Z0-9, unik për çdo kupon. */
export function newVerificationNo() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = randomBytes(16);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}
