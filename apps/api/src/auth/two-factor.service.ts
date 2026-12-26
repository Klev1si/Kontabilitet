import { ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { verify } from '@node-rs/argon2';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DbService, type Tx } from '../db/db.service';
import { firmMembers, firms, userRecoveryCodes, users } from '../db/schema';
import {
  hashRecoveryCode, looksLikeRecoveryCode, newRecoveryCodes, newTotpSecret, openSecret, otpauthUri, sealSecret, verifyTotp,
} from './totp';

const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;
const CHALLENGE_MINUTES = 5;

/** Verifikimi me dy hapa: aktivizimi, kyçja me kod, kodet rezervë dhe kërkesa e zyrës. */
@Injectable()
export class TwoFactorService {
  constructor(
    private readonly dbs: DbService,
    private readonly jwt: JwtService,
  ) {}

  /** Përdoruesi duhet ta aktivizojë sepse një zyrë ku është anëtar e kërkon. */
  async requiredBy(userId: string, tx: Tx | DbService['db'] = this.dbs.db) {
    return tx
      .select({ id: firms.id, name: firms.name })
      .from(firmMembers)
      .innerJoin(firms, eq(firms.id, firmMembers.firmId))
      .where(and(eq(firmMembers.userId, userId), eq(firms.requireTwoFactor, true)));
  }

  async status(userId: string) {
    const [u] = await this.dbs.db
      .select({ enabledAt: users.twoFactorEnabledAt, pending: users.twoFactorPending })
      .from(users)
      .where(eq(users.id, userId));
    if (!u) throw new UnauthorizedException();
    const [{ left }] = await this.dbs.db
      .select({ left: sql<number>`count(*)::int` })
      .from(userRecoveryCodes)
      .where(and(eq(userRecoveryCodes.userId, userId), isNull(userRecoveryCodes.usedAt)));
    const required = await this.requiredBy(userId);
    return {
      enabled: u.enabledAt != null,
      enabledAt: u.enabledAt,
      pending: u.pending != null && u.enabledAt == null,
      recoveryCodesLeft: u.enabledAt ? left : 0,
      requiredBy: required.map((f) => f.name),
    };
  }

  /** Hapi i parë: sekret i ri (pret konfirmimin me kod). Kërkon fjalëkalimin. */
  async setup(userId: string, password: string) {
    const u = await this.user(userId);
    await this.checkPassword(u.passwordHash, password);
    if (u.twoFactorEnabledAt) throw new ConflictException('Verifikimi me dy hapa është tashmë aktiv');
    const secret = newTotpSecret();
    await this.dbs.db.update(users).set({ twoFactorPending: sealSecret(secret) }).where(eq(users.id, userId));
    return { secret, uri: otpauthUri(secret, u.email) };
  }

  /** Hapi i dytë: kodi i parë nga aplikacioni e aktivizon; kthehen kodet rezervë (shfaqen vetëm një herë). */
  async enable(userId: string, code: string) {
    const r = await this.dbs.anonymous(async (tx): Promise<{ recoveryCodes: string[] } | { error: string }> => {
      const u = await this.user(userId, tx, true);
      if (u.twoFactorEnabledAt) throw new ConflictException('Verifikimi me dy hapa është tashmë aktiv');
      if (!u.twoFactorPending) throw new ConflictException('Fillo nga hapi i parë: krijo kodin QR');
      this.checkLock(u);
      const step = verifyTotp(openSecret(u.twoFactorPending), code, null);
      if (step == null) return { error: 'Kodi nuk është i saktë. Kontrollo që ora e telefonit është e saktë.' };
      await tx.update(users).set({
        twoFactorSecret: u.twoFactorPending, twoFactorPending: null, twoFactorEnabledAt: new Date(),
        twoFactorLastStep: step, twoFactorFailures: 0, twoFactorLockedUntil: null,
      }).where(eq(users.id, userId));
      return { recoveryCodes: await this.replaceRecoveryCodes(tx, userId) };
    });
    if ('error' in r) return this.fail(userId, r.error);
    return r;
  }

  async disable(userId: string, password: string, code: string) {
    const u = await this.user(userId);
    await this.checkPassword(u.passwordHash, password);
    if (!u.twoFactorEnabledAt) throw new ConflictException('Verifikimi me dy hapa nuk është aktiv');
    const required = await this.requiredBy(userId);
    if (required.length) {
      throw new ConflictException(`Nuk mund ta çaktivizosh: e kërkon zyra ${required.map((f) => f.name).join(', ')}`);
    }
    await this.verifyCode(userId, code);
    await this.dbs.anonymous(async (tx) => {
      await tx.update(users).set({
        twoFactorSecret: null, twoFactorPending: null, twoFactorEnabledAt: null, twoFactorLastStep: null,
        twoFactorFailures: 0, twoFactorLockedUntil: null,
      }).where(eq(users.id, userId));
      await tx.delete(userRecoveryCodes).where(eq(userRecoveryCodes.userId, userId));
    });
  }

  async regenerateRecoveryCodes(userId: string, code: string) {
    const u = await this.user(userId);
    if (!u.twoFactorEnabledAt) throw new ConflictException('Verifikimi me dy hapa nuk është aktiv');
    await this.verifyCode(userId, code, false);
    return { recoveryCodes: await this.dbs.anonymous((tx) => this.replaceRecoveryCodes(tx, userId)) };
  }

  // ---------- Kyçja ----------

  /** Tokeni i shkurtër që lidh hapin e dytë me fjalëkalimin e verifikuar (nuk është sesion). */
  challenge(userId: string, version: number) {
    return this.jwt.signAsync({ sub: userId, purpose: '2fa', version }, { expiresIn: `${CHALLENGE_MINUTES}m` });
  }

  async userFromChallenge(token: string) {
    try {
      const p = await this.jwt.verifyAsync<{ sub: string; purpose?: string; version?: number }>(token);
      if (p.purpose !== '2fa' || (await this.user(p.sub)).sessionVersion !== (p.version ?? 0)) throw new Error();
      return { userId: p.sub, version: p.version ?? 0 };
    } catch {
      throw new UnauthorizedException('Koha për kodin skadoi. Kyçu përsëri.');
    }
  }

  /**
   * Verifikon kodin nga aplikacioni ose një kod rezervë (që shënohet i përdorur).
   * Pas 5 gabimeve, verifikimi bllokohet për 15 minuta.
   */
  async verifyCode(userId: string, code: string, allowRecovery = true): Promise<'totp' | 'recovery'> {
    const r = await this.dbs.anonymous(async (tx): Promise<{ ok: 'totp' | 'recovery' } | { error: string }> => {
      const u = await this.user(userId, tx, true);
      if (!u.twoFactorEnabledAt || !u.twoFactorSecret) throw new ConflictException('Verifikimi me dy hapa nuk është aktiv');
      this.checkLock(u);
      if (allowRecovery && looksLikeRecoveryCode(code)) {
        const used = await tx.update(userRecoveryCodes).set({ usedAt: new Date() })
          .where(and(eq(userRecoveryCodes.userId, userId), eq(userRecoveryCodes.codeHash, hashRecoveryCode(code)), isNull(userRecoveryCodes.usedAt)))
          .returning({ id: userRecoveryCodes.id });
        if (!used.length) return { error: 'Kodi rezervë nuk është i saktë ose është përdorur' };
        await tx.update(users).set({ twoFactorFailures: 0, twoFactorLockedUntil: null }).where(eq(users.id, userId));
        return { ok: 'recovery' };
      }
      const step = verifyTotp(openSecret(u.twoFactorSecret), code, u.twoFactorLastStep);
      if (step == null) return { error: 'Kodi nuk është i saktë' };
      await tx.update(users).set({ twoFactorLastStep: step, twoFactorFailures: 0, twoFactorLockedUntil: null }).where(eq(users.id, userId));
      return { ok: 'totp' };
    });
    if ('error' in r) return this.fail(userId, r.error);
    return r.ok;
  }

  // ---------- Kërkesa e zyrës ----------

  async setFirmRequirement(userId: string, firmId: string, require: boolean) {
    const [m] = await this.dbs.db
      .select({ role: firmMembers.role })
      .from(firmMembers)
      .where(and(eq(firmMembers.firmId, firmId), eq(firmMembers.userId, userId)));
    if (!m || (m.role !== 'owner' && m.role !== 'admin')) throw new ForbiddenException('Vetëm pronari ose administratori i zyrës');
    if (require) {
      const u = await this.user(userId);
      if (!u.twoFactorEnabledAt) throw new ConflictException('Aktivizo së pari verifikimin me dy hapa për veten');
    }
    await this.dbs.db.update(firms).set({ requireTwoFactor: require }).where(eq(firms.id, firmId));
    const members = await this.dbs.db
      .select({ fullName: users.fullName, email: users.email, enabled: sql<boolean>`${users.twoFactorEnabledAt} is not null` })
      .from(firmMembers)
      .innerJoin(users, eq(users.id, firmMembers.userId))
      .where(eq(firmMembers.firmId, firmId))
      .orderBy(users.fullName);
    return { requireTwoFactor: require, members };
  }

  async firmStatus(userId: string, firmId: string) {
    const [m] = await this.dbs.db
      .select({ role: firmMembers.role, require: firms.requireTwoFactor })
      .from(firmMembers)
      .innerJoin(firms, eq(firms.id, firmMembers.firmId))
      .where(and(eq(firmMembers.firmId, firmId), eq(firmMembers.userId, userId)));
    if (!m || (m.role !== 'owner' && m.role !== 'admin')) throw new ForbiddenException('Vetëm pronari ose administratori i zyrës');
    const members = await this.dbs.db
      .select({ fullName: users.fullName, email: users.email, enabled: sql<boolean>`${users.twoFactorEnabledAt} is not null` })
      .from(firmMembers)
      .innerJoin(users, eq(users.id, firmMembers.userId))
      .where(eq(firmMembers.firmId, firmId))
      .orderBy(users.fullName);
    return { requireTwoFactor: m.require, members };
  }

  // ---------- Ndihmës ----------

  private async user(userId: string, tx: Tx | DbService['db'] = this.dbs.db, lock = false) {
    const q = tx.select().from(users).where(eq(users.id, userId));
    const [u] = lock ? await q.for('update') : await q;
    if (!u?.email || !u.passwordHash) throw new UnauthorizedException();
    return { ...u, email: u.email, passwordHash: u.passwordHash };
  }

  private async checkPassword(hash: string, password: string) {
    const ok = await verify(hash, password).catch(() => false);
    if (!ok) throw new UnauthorizedException('Fjalëkalimi nuk është i saktë');
  }

  private checkLock(u: { twoFactorLockedUntil: Date | null }) {
    if (u.twoFactorLockedUntil && u.twoFactorLockedUntil > new Date()) {
      const min = Math.ceil((u.twoFactorLockedUntil.getTime() - Date.now()) / 60000);
      throw new HttpException(`Shumë kode të gabuara. Provo përsëri pas ${min} minutash.`, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  /** Gabimi numërohet pasi mbyllet transaksioni i verifikimit (që e mban rreshtin të bllokuar). */
  private async fail(userId: string, message: string): Promise<never> {
    const lockUntil = new Date(Date.now() + LOCK_MINUTES * 60_000);
    await this.dbs.db.update(users).set({
      twoFactorFailures: sql`case when ${users.twoFactorFailures} + 1 >= ${MAX_FAILURES} then 0 else ${users.twoFactorFailures} + 1 end`,
      twoFactorLockedUntil: sql`case when ${users.twoFactorFailures} + 1 >= ${MAX_FAILURES} then ${lockUntil.toISOString()}::timestamptz else ${users.twoFactorLockedUntil} end`,
    }).where(eq(users.id, userId));
    throw new UnauthorizedException(message);
  }

  private async replaceRecoveryCodes(tx: Tx, userId: string) {
    const codes = newRecoveryCodes();
    await tx.delete(userRecoveryCodes).where(eq(userRecoveryCodes.userId, userId));
    await tx.insert(userRecoveryCodes).values(codes.map((c) => ({ userId, codeHash: hashRecoveryCode(c) })));
    return codes;
  }
}
