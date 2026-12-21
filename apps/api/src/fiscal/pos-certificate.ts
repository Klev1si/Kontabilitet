import { BadRequestException } from '@nestjs/common';
import { createPublicKey, X509Certificate } from 'node:crypto';

type Device = { environment: string; publicKeyPem: string; certificatePem: string | null };
const labels = {
  simulation: 'Simulim pa certifikatë',
  missing: 'Mungon certifikata e POS-it',
  invalid: 'Certifikata ose çelësi i POS-it nuk lexohet',
  mismatch: 'Certifikata nuk përputhet me çelësin e POS-it',
  future: 'Certifikata e POS-it nuk ka hyrë ende në fuqi',
  expired: 'Certifikata e POS-it ka skaduar',
  expiring: 'Certifikata e POS-it skadon brenda 30 ditësh',
  valid: 'Afati dhe çelësi përputhen',
};

function result(status: keyof typeof labels, until?: number) {
  return { status, label: labels[status], expiresAt: until === undefined ? null : new Date(until).toISOString(),
    blocked: status !== 'simulation' && status !== 'valid' && status !== 'expiring' };
}

// Local issuance checks only. The authority remains responsible for trust and revocation.
export function inspectCertificate(device: Device, now = Date.now()) {
  if (device.environment === 'simulation') return result('simulation');
  if (!device.certificatePem) return result('missing');
  try {
    const cert = new X509Certificate(device.certificatePem);
    const from = Date.parse(cert.validFrom);
    const until = Date.parse(cert.validTo);
    if (!Number.isFinite(from) || !Number.isFinite(until) || from >= until) return result('invalid');
    if (!cert.publicKey.equals(createPublicKey(device.publicKeyPem))) return result('mismatch', until);
    if (now < from) return result('future', until);
    if (now >= until) return result('expired', until);
    return result(until - now <= 30 * 86400000 ? 'expiring' : 'valid', until);
  } catch {
    return result('invalid');
  }
}

export function requireCertificate(device: Device) {
  const check = inspectCertificate(device);
  if (check.blocked) throw new BadRequestException(check.label);
}
