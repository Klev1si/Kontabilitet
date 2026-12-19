import { BadRequestException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '../db/db.service';

export const PreferencesSchema = z.object({
  bank: z.union([z.literal('all'), z.literal('none'), z.uuid()]),
  logo: z.string().max(400000).nullable(),
  layout: z.enum(['classic', 'modern']).default('classic'),
  accent: z.enum(['#0f172a', '#1e40af', '#0f766e', '#6b21a8', '#9f1239']).default('#0f172a'),
  closing: z.string().trim().max(160).regex(/^[^\r\n]*$/).default(''),
}).strict();

export type Preferences = z.infer<typeof PreferencesSchema>;

export async function invoicePreferences(tx: Tx, businessId: string): Promise<Preferences> {
  const [row] = (await tx.execute<Preferences>(sql`
    SELECT coalesce(bank_account_id::text, bank_mode) AS bank, logo_png AS logo, layout, accent, closing
    FROM invoice_preferences WHERE business_id = ${businessId}
  `)).rows;
  return row ?? PreferencesSchema.parse({ bank: 'all', logo: null });
}

// Klienti e zvogëlon logon para ngarkimit. Rivizatojmë vetëm pikselët e figurës.
export async function normalizeLogo(data: string | null) {
  if (data === null) return null;
  const invalid = new BadRequestException('Logo e pavlefshme. Zgjidh një imazh tjetër PNG ose JPEG.');
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length < 33 || bytes.subarray(0, 16).toString('hex') !== '89504e470d0a1a0a0000000d49484452') throw invalid;
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (!width || !height || width > 480 || height > 200) throw invalid;
  const { loadImage, createCanvas } = await import('@napi-rs/canvas');
  const image = await loadImage(bytes).catch(() => { throw invalid; });
  if (image.width !== width || image.height !== height) throw invalid;
  const canvas = createCanvas(width, height);
  canvas.getContext('2d').drawImage(image, 0, 0);
  const logo = canvas.toBuffer('image/png').toString('base64');
  if (logo.length > 400000) throw new BadRequestException('Zgjidh një logo më të vogël.');
  return logo;
}
