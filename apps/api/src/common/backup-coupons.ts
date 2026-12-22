/**
 * Afatet për blloqet rezervë të kuponëve kur arka fiskale nuk punon.
 *
 * Udhëzimi Administrativ MF 01/2026, neni 45 paragrafët 5 dhe 6.
 */

/** Pajisja rregullohet ose zëvendësohet brenda kaq orësh nga fillimi i ndërprerjes. */
export const REPAIR_HOURS = 48;
/** Kuponët e letrës regjistrohen në sistem brenda kaq ditësh pas afatit të rregullimit. */
export const REGISTER_DAYS = 5;

export function outageDeadlines(startedAt: Date) {
  const repairBy = new Date(startedAt.getTime() + REPAIR_HOURS * 3_600_000);
  const registerBy = new Date(repairBy.getTime() + REGISTER_DAYS * 86_400_000);
  return { repairBy, registerBy };
}

/** Numrat e bllokut që mungojnë nën numrin më të madh të shënuar (as të regjistruar, as të prishur). */
export function numberGaps(firstNo: number, used: number[], limit = 50) {
  if (used.length === 0) return [];
  const set = new Set(used);
  const max = Math.max(...used);
  const gaps: number[] = [];
  for (let n = firstNo; n < max && gaps.length < limit; n++) if (!set.has(n)) gaps.push(n);
  return gaps;
}

/** Numri i parë i pashënuar i bllokut, ose null kur blloku është mbushur. */
export function nextFree(firstNo: number, lastNo: number, used: number[]) {
  const set = new Set(used);
  for (let n = firstNo; n <= lastNo; n++) if (!set.has(n)) return n;
  return null;
}

/**
 * Neni 44. Afati nis me ndërprerjen. Sinkronizimi me serverin nuk konfirmon pranimin në ATK.
 */
export const OFFLINE_MAX_HOURS = 48;
