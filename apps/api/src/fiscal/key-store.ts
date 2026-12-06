import { CreateKeyCommand, GetPublicKeyCommand, KMSClient, ScheduleKeyDeletionCommand, SignCommand } from '@aws-sdk/client-kms';
import { Logger } from '@nestjs/common';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { decryptKey, encryptKey, newKeyPair } from './atk-protocol';

export { derToRaw } from './atk-protocol';

/**
 * Ku ruhet çelësi privat i pajisjes fiskale. ATK kërkon që çelësi të mos dalë kurrë nga "pajisja":
 * - `local`: çelësi krijohet në server dhe ruhet i enkriptuar (AES-256-GCM me FISCAL_KEY_SECRET). Për zhvillim dhe prova.
 * - `aws-kms`: çelësi krijohet brenda AWS KMS (ECC_NIST_P256, SIGN_VERIFY) dhe nuk del kurrë prej andej; serveri ruan vetëm
 *   referencën dhe i kërkon KMS-it nënshkrimin (ECDSA_SHA_256 mbi SHA-256 të të dhënave). Për prodhim.
 * Zgjedhja për pajisjet e reja: `FISCAL_KEY_STORE=local|aws-kms`. Pajisjet ekzistuese vazhdojnë me çelësin e tyre,
 * sipas parashtesës së referencës së ruajtur (`v1:` lokal, `aws-kms:` KMS).
 */
export type KeyStoreKind = 'local' | 'aws-kms';
export type KmsLike = { send(command: object): Promise<Record<string, unknown>> };

const KMS_PREFIX = 'aws-kms:';
const pem = (label: string, der: Uint8Array) =>
  `-----BEGIN ${label}-----\n${Buffer.from(der).toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END ${label}-----\n`;

export const keyStoreOf = (ref: string): KeyStoreKind => (ref.startsWith(KMS_PREFIX) ? 'aws-kms' : 'local');

export class FiscalKeyStore {
  private readonly log = new Logger('FiscalKeyStore');
  private kmsClient?: KmsLike;

  /** `kms` vetëm për teste; përndryshe klienti i AWS lexon rajonin dhe kredencialet nga mjedisi (AWS_REGION, roli i serverit). */
  constructor(kms?: KmsLike, private readonly configured: KeyStoreKind = (process.env.FISCAL_KEY_STORE === 'aws-kms' ? 'aws-kms' : 'local')) {
    this.kmsClient = kms;
  }

  get kind(): KeyStoreKind {
    return this.configured;
  }

  private kms(): KmsLike {
    this.kmsClient ??= new KMSClient({}) as unknown as KmsLike;
    return this.kmsClient;
  }

  /** Krijon çelësin e ri të pajisjes; kthen referencën që ruhet në bazë dhe çelësin publik. */
  async create(label: string): Promise<{ ref: string; publicKeyPem: string; kind: KeyStoreKind }> {
    if (this.configured === 'local') {
      const k = newKeyPair();
      return { ref: encryptKey(k.privateKeyPem), publicKeyPem: k.publicKeyPem, kind: 'local' };
    }
    const created = await this.kms().send(new CreateKeyCommand({
      KeySpec: 'ECC_NIST_P256', KeyUsage: 'SIGN_VERIFY', Description: `Kontabilist: çelësi fiskal ${label}`.slice(0, 8192),
      Tags: [{ TagKey: 'app', TagValue: 'kontabilist-fiscal' }],
    }));
    const meta = created.KeyMetadata as { Arn?: string; KeyId?: string } | undefined;
    const keyId = meta?.Arn ?? meta?.KeyId;
    if (!keyId) throw new Error('KMS nuk ktheu ID e çelësit');
    const pub = await this.kms().send(new GetPublicKeyCommand({ KeyId: keyId }));
    this.log.log(`U krijua çelësi KMS për ${label}`);
    return { ref: KMS_PREFIX + keyId, publicKeyPem: pem('PUBLIC KEY', pub.PublicKey as Uint8Array), kind: 'aws-kms' };
  }

  /** Çelësi që s'u përdor (p.sh. ATK refuzoi regjistrimin): në KMS planifikohet fshirja pas 7 ditësh. */
  async discard(ref: string) {
    if (!ref.startsWith(KMS_PREFIX)) return;
    try {
      await this.kms().send(new ScheduleKeyDeletionCommand({ KeyId: ref.slice(KMS_PREFIX.length), PendingWindowInDays: 7 }));
    } catch (e) {
      this.log.warn(`Çelësi KMS i papërdorur nuk u planifikua për fshirje: ${(e as Error).message}`);
    }
  }

  /** Nënshkrimi ECDSA P-256 / SHA-256 i të dhënave, në DER (ASN.1), si e kërkon ATK. */
  async sign(ref: string, data: Buffer): Promise<Buffer> {
    if (!ref.startsWith(KMS_PREFIX)) return sign('sha256', data, createPrivateKey(decryptKey(ref)));
    const r = await this.kms().send(new SignCommand({
      KeyId: ref.slice(KMS_PREFIX.length), Message: createHash('sha256').update(data).digest(),
      MessageType: 'DIGEST', SigningAlgorithm: 'ECDSA_SHA_256',
    }));
    return Buffer.from(r.Signature as Uint8Array);
  }

  async signBase64(ref: string, base64: string) {
    return (await this.sign(ref, Buffer.from(base64))).toString('base64');
  }
}
