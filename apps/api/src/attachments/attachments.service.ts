import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import type { BusinessContext } from '../businesses/business-access';
import type { Permission } from '../common/permissions';
import { PERMISSION_LABELS } from '../common/permissions';
import { DbService } from '../db/db.service';
import { attachments, clientDocuments, taxDeclarations, users } from '../db/schema';
import { AttachmentStorage } from './storage';

export const ATTACHMENT_ENTITIES = ['invoice', 'asset', 'declaration', 'cash_document', 'journal_entry', 'customs', 'credit_note'] as const;
export type AttachmentEntity = (typeof ATTACHMENT_ENTITIES)[number];

/** Leja për të parë dhe për të shtuar/fshirë bashkëngjitjet e çdo lloji dokumenti. */
export const ATTACHMENT_ACCESS: Record<AttachmentEntity, { read: Permission; write: Permission }> = {
  invoice: { read: 'invoices.read', write: 'invoices.create' },
  credit_note: { read: 'invoices.read', write: 'invoices.issue' },
  customs: { read: 'invoices.read', write: 'invoices.issue' },
  asset: { read: 'assets.read', write: 'assets.manage' },
  declaration: { read: 'reports.read', write: 'journal.post' },
  cash_document: { read: 'cash.read', write: 'cash.manage' },
  journal_entry: { read: 'journal.read', write: 'journal.create' },
};

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

/** Llojet e lejuara: dokumente, imazhe dhe tabela; me kontrollin e shenjave të para të skedarit kur ka të tilla. */
const TYPES: { ext: string[]; mime: string; magic?: (b: Buffer) => boolean }[] = [
  { ext: ['pdf'], mime: 'application/pdf', magic: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  { ext: ['png'], mime: 'image/png', magic: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { ext: ['jpg', 'jpeg'], mime: 'image/jpeg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: ['webp'], mime: 'image/webp', magic: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
  { ext: ['xlsx'], mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', magic: (b) => b[0] === 0x50 && b[1] === 0x4b },
  { ext: ['docx'], mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', magic: (b) => b[0] === 0x50 && b[1] === 0x4b },
  { ext: ['xls'], mime: 'application/vnd.ms-excel' },
  { ext: ['doc'], mime: 'application/msword' },
  { ext: ['csv'], mime: 'text/csv' },
  { ext: ['txt'], mime: 'text/plain' },
  { ext: ['xml'], mime: 'application/xml' },
];

export type UploadedFile = { originalname: string; mimetype: string; size: number; buffer: Buffer };

/** Kontrolli i skedarit para ruajtjes: madhësia, lloji sipas prapashtesës dhe shenjave të para; kthen emrin e pastruar dhe SHA-256. */
export function checkUpload(file: UploadedFile | undefined): { name: string; mime: string; sha256: string; file: UploadedFile } {
  if (!file || !file.size) throw new BadRequestException('Zgjidh një skedar');
  if (file.size > MAX_ATTACHMENT_BYTES) throw new BadRequestException('Skedari është më i madh se 20 MB');
  const name = file.originalname.normalize('NFC').replace(/[\\/\x00-\x1f]/g, '_').slice(-200) || 'skedar';
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  const type = TYPES.find((t) => t.ext.includes(ext));
  if (!type) throw new BadRequestException('Lloj skedari i palejuar: PDF, imazh (PNG, JPG, WEBP), Excel, Word, CSV, TXT ose XML');
  if (type.magic && !type.magic(file.buffer)) throw new BadRequestException('Përmbajtja e skedarit nuk përputhet me llojin e tij');
  return { name, mime: type.mime, sha256: createHash('sha256').update(file.buffer).digest('hex'), file };
}

@Injectable()
export class AttachmentsService {
  private readonly log = new Logger('Attachments');
  constructor(
    private readonly dbs: DbService,
    private readonly storage: AttachmentStorage,
  ) {}

  private async check(ctx: BusinessContext, entity: AttachmentEntity, id: string, kind: 'read' | 'write') {
    const p = ATTACHMENT_ACCESS[entity][kind];
    if (!ctx.permissions.includes(p)) throw new ForbiddenException(`Roli juaj nuk lejon ${PERMISSION_LABELS[p]}`);
    if (entity === 'declaration' && !ctx.permissions.includes(kind === 'read' ? 'payroll.read' : 'payroll.manage')) {
      const [payroll] = await this.dbs.inBusiness(ctx.userId, ctx.businessId, tx => tx.select({ id: taxDeclarations.id })
        .from(taxDeclarations).where(and(eq(taxDeclarations.id, id), eq(taxDeclarations.kind, 'payroll'))));
      if (payroll) throw new ForbiddenException('Kërkohet leja për pagat.');
    }
  }

  async list(ctx: BusinessContext, entity: AttachmentEntity, entityId: string) {
    await this.check(ctx, entity, entityId, 'read');
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => tx
      .select({
        id: attachments.id, fileName: attachments.fileName, mimeType: attachments.mimeType, size: attachments.size, sha256: attachments.sha256,
        createdAt: attachments.createdAt, uploadedBy: users.fullName,
      })
      .from(attachments).innerJoin(users, eq(users.id, attachments.uploadedBy))
      .where(and(eq(attachments.entity, entity), eq(attachments.entityId, entityId), isNull(attachments.deletedAt)))
      .orderBy(asc(attachments.createdAt)));
  }

  async upload(ctx: BusinessContext, entity: AttachmentEntity, entityId: string, file: UploadedFile | undefined) {
    await this.check(ctx, entity, entityId, 'write');
    if (!file) throw new BadRequestException('Zgjidh një skedar');
    const { name, mime, sha256 } = checkUpload(file);
    const type = { mime };
    const key = this.storage.key(ctx.businessId, sha256);
    await this.storage.put(key, file.buffer);
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [a] = await tx.insert(attachments).values({
        businessId: ctx.businessId, entity, entityId, fileName: name, mimeType: type.mime, size: file.size, sha256, storageKey: key, uploadedBy: ctx.userId,
      }).returning({ id: attachments.id, fileName: attachments.fileName, mimeType: attachments.mimeType, size: attachments.size, sha256: attachments.sha256, createdAt: attachments.createdAt });
      await tx.execute(sql`insert into audit_log (business_id, user_id, action, entity, entity_id, data)
        values (${ctx.businessId}, ${ctx.userId}, 'attach', ${entity}, ${entityId}, ${JSON.stringify({ attachmentId: a.id, fileName: name, size: file.size, sha256 })}::jsonb)`);
      return a;
    });
  }

  private async load(ctx: BusinessContext, id: string) {
    const [a] = await this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => tx.select().from(attachments).where(eq(attachments.id, id)));
    if (!a || a.deletedAt) throw new NotFoundException('Bashkëngjitja nuk u gjet');
    return a;
  }

  async download(ctx: BusinessContext, id: string) {
    const a = await this.load(ctx, id);
    await this.check(ctx, a.entity, a.entityId, 'read');
    const body = await this.storage.get(a.storageKey).catch(() => { throw new NotFoundException('Skedari mungon në ruajtje'); });
    return { body, fileName: a.fileName, mimeType: a.mimeType };
  }

  async remove(ctx: BusinessContext, id: string) {
    const a = await this.load(ctx, id);
    await this.check(ctx, a.entity, a.entityId, 'write');
    const stillUsed = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await tx.update(attachments).set({ deletedAt: new Date(), deletedBy: ctx.userId }).where(eq(attachments.id, id));
      await tx.execute(sql`insert into audit_log (business_id, user_id, action, entity, entity_id, data)
        values (${ctx.businessId}, ${ctx.userId}, 'detach', ${a.entity}, ${a.entityId}, ${JSON.stringify({ attachmentId: id, fileName: a.fileName, sha256: a.sha256 })}::jsonb)`);
      const [o] = await tx.select({ id: attachments.id }).from(attachments).where(and(eq(attachments.storageKey, a.storageKey), isNull(attachments.deletedAt))).limit(1);
      // Edhe dokumenti i ngarkuar në portal mban skedarin (nuk fshihet kurrë)
      const [d] = await tx.select({ id: clientDocuments.id }).from(clientDocuments).where(eq(clientDocuments.storageKey, a.storageKey)).limit(1);
      return !!o || !!d;
    });
    // Skedari hiqet vetëm kur asnjë bashkëngjitje tjetër e biznesit nuk e përdor.
    if (!stillUsed) await this.storage.remove(a.storageKey).catch((e) => this.log.warn(`Skedari ${a.storageKey} nuk u hoq: ${(e as Error).message}`));
  }
}
