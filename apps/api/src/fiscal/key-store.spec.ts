import 'reflect-metadata';
import * as x509 from '@peculiar/x509';
import { CreateKeyCommand, GetPublicKeyCommand, ScheduleKeyDeletionCommand, SignCommand } from '@aws-sdk/client-kms';
import { createHash, generateKeyPairSync, randomBytes, verify, webcrypto, type KeyObject } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createCsr, derToRaw } from './atk-protocol';
import { FiscalKeyStore, keyStoreOf } from './key-store';

// ---- KMS e rreme: çelësat mbahen këtu dhe nënshkruajnë një digest SHA-256 me ECDSA P-256 (si KMS me MessageType DIGEST) ----
const P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const G: [bigint, bigint] = [
  0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n,
  0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n,
];
const mod = (a: bigint, m: bigint) => ((a % m) + m) % m;
const pow = (b: bigint, e: bigint, m: bigint) => { let r = 1n; b = mod(b, m); for (; e > 0n; e >>= 1n, b = (b * b) % m) if (e & 1n) r = (r * b) % m; return r; };
const inv = (a: bigint, m: bigint) => pow(a, m - 2n, m);
type Pt = [bigint, bigint] | null;
function add(a: Pt, b: Pt): Pt {
  if (!a) return b;
  if (!b) return a;
  if (a[0] === b[0] && mod(a[1] + b[1], P) === 0n) return null;
  const l = a[0] === b[0] ? mod(3n * a[0] * a[0] - 3n, P) * inv(2n * a[1], P) : mod(b[1] - a[1], P) * inv(mod(b[0] - a[0], P), P);
  const x = mod(l * l - a[0] - b[0], P);
  return [x, mod(l * (a[0] - x) - a[1], P)];
}
function mul(k: bigint, p: Pt): Pt { let r: Pt = null; for (; k > 0n; k >>= 1n, p = add(p, p)) if (k & 1n) r = add(r, p); return r; }
const big = (b: Buffer) => BigInt(`0x${b.toString('hex') || '0'}`);
const derInt = (v: bigint) => { let h = v.toString(16); if (h.length % 2) h = `0${h}`; let b = Buffer.from(h, 'hex'); if (b[0] & 0x80) b = Buffer.concat([Buffer.alloc(1), b]); return Buffer.concat([Buffer.from([2, b.length]), b]); };
function ecdsaDigest(d: bigint, digest: Buffer) {
  for (;;) {
    const k = mod(big(randomBytes(32)), N);
    if (k === 0n) continue;
    const r = mod(mul(k, G)![0], N);
    const s = mod(inv(k, N) * (big(digest) + r * d), N);
    if (r === 0n || s === 0n) continue;
    const body = Buffer.concat([derInt(r), derInt(s)]);
    return Buffer.concat([Buffer.from([0x30, body.length]), body]);
  }
}

class FakeKms {
  keys = new Map<string, { priv: KeyObject; pub: KeyObject }>();
  calls: { name: string; input: Record<string, unknown> }[] = [];
  async send(cmd: object) {
    const input = (cmd as { input: Record<string, unknown> }).input;
    this.calls.push({ name: cmd.constructor.name, input });
    if (cmd instanceof CreateKeyCommand) {
      const id = `arn:aws:kms:eu-central-1:111122223333:key/${this.keys.size + 1}`;
      const k = generateKeyPairSync('ec', { namedCurve: 'P-256' });
      this.keys.set(id, { priv: k.privateKey, pub: k.publicKey });
      return { KeyMetadata: { Arn: id, KeyId: String(this.keys.size) } };
    }
    if (cmd instanceof GetPublicKeyCommand) return { PublicKey: new Uint8Array(this.keys.get(String(input.KeyId))!.pub.export({ type: 'spki', format: 'der' })) };
    if (cmd instanceof SignCommand) {
      const k = this.keys.get(String(input.KeyId))!;
      const d = big(Buffer.from(k.priv.export({ format: 'jwk' }).d!, 'base64url'));
      return { Signature: new Uint8Array(ecdsaDigest(d, Buffer.from(input.Message as Uint8Array))) };
    }
    if (cmd instanceof ScheduleKeyDeletionCommand) return {};
    throw new Error(`E papritur: ${cmd.constructor.name}`);
  }
}

describe('Ruajtja e çelësave fiskalë', () => {
  it('lokal: çelësi i enkriptuar nënshkruan dhe verifikohet me çelësin publik', async () => {
    const ks = new FiscalKeyStore(undefined, 'local');
    const k = await ks.create('POS 1');
    expect(k.kind).toBe('local');
    expect(k.ref.startsWith('v1:')).toBe(true);
    expect(keyStoreOf(k.ref)).toBe('local');
    const data = Buffer.from('kupon-base64');
    expect(verify('sha256', data, k.publicKeyPem, await ks.sign(k.ref, data))).toBe(true);
  });

  it('AWS KMS: çelësi krijohet në KMS, serveri ruan vetëm referencën; KMS nënshkruan digest-in', async () => {
    const kms = new FakeKms();
    const ks = new FiscalKeyStore(kms, 'aws-kms');
    const k = await ks.create('Market · dega 1 · POS 2');
    expect(k).toMatchObject({ kind: 'aws-kms', ref: 'aws-kms:arn:aws:kms:eu-central-1:111122223333:key/1' });
    expect(keyStoreOf(k.ref)).toBe('aws-kms');
    expect(kms.calls[0]).toMatchObject({ name: 'CreateKeyCommand', input: { KeySpec: 'ECC_NIST_P256', KeyUsage: 'SIGN_VERIFY' } });
    expect(k.publicKeyPem).toContain('BEGIN PUBLIC KEY');

    const data = Buffer.from('Q2tVSUFCQ1VGRmhoaGhoaA==');
    const sig = await ks.sign(k.ref, data);
    expect(kms.calls.at(-1)).toMatchObject({
      name: 'SignCommand', input: { KeyId: 'arn:aws:kms:eu-central-1:111122223333:key/1', MessageType: 'DIGEST', SigningAlgorithm: 'ECDSA_SHA_256' },
    });
    expect(Buffer.from(kms.calls.at(-1)!.input.Message as Uint8Array)).toEqual(createHash('sha256').update(data).digest());
    // Nënshkrimi i KMS verifikohet si nënshkrimi i zakonshëm që pret ATK (SHA-256 + ECDSA, DER)
    expect(verify('sha256', data, k.publicKeyPem, sig)).toBe(true);
  });

  it('CSR për ATK nënshkruhet nga KMS pa e nxjerrë çelësin', async () => {
    const kms = new FakeKms();
    const ks = new FiscalKeyStore(kms, 'aws-kms');
    const k = await ks.create('POS');
    const csrPem = await createCsr((d) => ks.sign(k.ref, d), k.publicKeyPem, { nui: '811223344', posId: '2', branchId: '1', businessName: 'Market Dardania' });
    x509.cryptoProvider.set(webcrypto as unknown as Crypto);
    const csr = new x509.Pkcs10CertificateRequest(csrPem);
    expect(await csr.verify()).toBe(true);
    expect(csr.subject).toBe('C=RKS, O=811223344, OU=2, L=1, CN=Market Dardania');
    expect(kms.calls.some((c) => c.name === 'SignCommand')).toBe(true);
  });

  it('çelësi i papërdorur në KMS planifikohet për fshirje; ai lokal nuk prek KMS', async () => {
    const kms = new FakeKms();
    const ks = new FiscalKeyStore(kms, 'aws-kms');
    await ks.discard('aws-kms:arn:x');
    await ks.discard('v1:a:b:c');
    expect(kms.calls).toEqual([{ name: 'ScheduleKeyDeletionCommand', input: { KeyId: 'arn:x', PendingWindowInDays: 7 } }]);
  });

  it('DER → r‖s për WebCrypto, me mbushje me zero', () => {
    const der = Buffer.from('3044022000112233445566778899aabbccddeeff00112233445566778899aabbccddeeff0220' + '01'.repeat(32), 'hex');
    expect(derToRaw(der).toString('hex')).toBe('00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff' + '01'.repeat(32));
    const short = Buffer.from('300602010102017f', 'hex');
    expect(derToRaw(short)).toEqual(Buffer.concat([Buffer.alloc(31), Buffer.from([1]), Buffer.alloc(31), Buffer.from([0x7f])]));
  });
});
