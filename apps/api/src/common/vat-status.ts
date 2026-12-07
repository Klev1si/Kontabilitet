import { eq } from 'drizzle-orm';
import type { Tx } from '../db/db.service';
import { businesses } from '../db/schema';

export type VatStatus = { vatRegistered: boolean; vatRegisteredFrom: string | null };

/** A është biznesi në TVSH në këtë datë: i regjistruar, dhe data nuk është para datës së regjistrimit. */
export function vatActiveOn(s: VatStatus, date: string) {
  return s.vatRegistered && (!s.vatRegisteredFrom || date >= s.vatRegisteredFrom);
}

export async function loadVatStatus(tx: Tx, businessId: string): Promise<VatStatus> {
  const [b] = await tx.select({ vatRegistered: businesses.vatRegistered, vatRegisteredFrom: businesses.vatRegisteredFrom })
    .from(businesses).where(eq(businesses.id, businessId));
  return b;
}

/** Format juridike të biznesit në Kosovë. */
export const LEGAL_FORMS = {
  bi: 'Biznes individual',
  shpk: 'Shoqëri me përgjegjësi të kufizuar (SH.P.K.)',
  sha: 'Shoqëri aksionare (SH.A.)',
  op: 'Ortakëri (O.P. / ShK)',
  other: 'Tjetër (OJQ, ndërmarrje publike, ...)',
} as const;
export type LegalForm = keyof typeof LEGAL_FORMS;
