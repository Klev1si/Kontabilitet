/** Tekstet e email-eve (shqip), në tekst të thjeshtë dhe HTML. */

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const nf = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const eur = (v: string | number) => `${nf.format(Number(v))} €`;
export const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const nl2br = (s: string) => esc(s).replace(/\n/g, '<br>');

export const DEFAULT_REMINDER_MESSAGE =
  'Sipas evidencës sonë, faturat e mëposhtme nuk janë paguar ende. Ju lutemi bëni pagesën sa më shpejt, '
  + 'ose na njoftoni nëse e keni kryer tashmë: në atë rast mos e merrni parasysh këtë kujtesë.';

export type ReminderInvoice = { number: string; issueDate: string; dueDate: string | null; total: string; remaining: string; daysOverdue: number };
export type Sender = { name: string; nui: string | null; address: string | null; municipality: string | null; ibans: { bank: string; iban: string }[] };

export function reminderEmail(p: { partnerName: string; invoices: ReminderInvoice[]; message?: string | null; sender: Sender; repeat: boolean }) {
  const total = p.invoices.reduce((s, i) => s + Math.round(Number(i.remaining) * 100), 0) / 100;
  const nums = p.invoices.map((i) => i.number);
  const subject = `${p.repeat ? 'Kujtesë e përsëritur' : 'Kujtesë'} për pagesë: ${nums.length === 1 ? `fatura ${nums[0]}` : `${nums.length} fatura`} · ${p.sender.name}`;
  const message = (p.message?.trim() || DEFAULT_REMINDER_MESSAGE);
  const when = (i: ReminderInvoice) => i.daysOverdue > 0 ? `vonuar ${i.daysOverdue} ditë` : i.daysOverdue === 0 ? 'afati sot' : `afati pas ${-i.daysOverdue} ditësh`;
  const lines = p.invoices.map((i) =>
    `- Fatura ${i.number}, e datës ${dmy(i.issueDate)}${i.dueDate ? `, me afat ${dmy(i.dueDate)}` : ''} (${when(i)}): ${eur(i.remaining)}${i.remaining !== i.total ? ` nga ${eur(i.total)}` : ''}`);
  const pay = p.sender.ibans.length
    ? `Pagesa në llogarinë ${p.sender.ibans.map((b) => `${b.bank} ${b.iban}`).join(' ose ')}, në emër të ${p.sender.name}. Në përshkrim shënoni numrin e faturës.`
    : 'Në përshkrimin e pagesës shënoni numrin e faturës.';
  const sig = [p.sender.name, p.sender.nui ? `NUI ${p.sender.nui}` : null, [p.sender.address, p.sender.municipality].filter(Boolean).join(', ') || null].filter(Boolean) as string[];

  const text = [`I/E nderuar ${p.partnerName},`, '', message, '', ...lines, '', `Gjithsej për pagesë: ${eur(total)}`, '', pay, '', 'Me respekt,', ...sig].join('\n');
  const td = 'padding:6px 8px;border-bottom:1px solid #e2e8f0';
  const html = `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#0f172a;line-height:1.5">
<p>I/E nderuar ${esc(p.partnerName)},</p>
<p>${nl2br(message)}</p>
<table style="border-collapse:collapse;margin:12px 0">
<thead><tr style="text-align:left;color:#475569"><th style="${td}">Fatura</th><th style="${td}">Data</th><th style="${td}">Afati</th><th style="${td}"></th><th style="${td};text-align:right">Për pagesë</th></tr></thead>
<tbody>${p.invoices.map((i) => `<tr><td style="${td}">${esc(i.number)}</td><td style="${td}">${dmy(i.issueDate)}</td><td style="${td}">${i.dueDate ? dmy(i.dueDate) : ''}</td><td style="${td};color:${i.daysOverdue > 0 ? '#b91c1c' : '#475569'}">${when(i)}</td><td style="${td};text-align:right">${eur(i.remaining)}</td></tr>`).join('')}
<tr><td style="padding:6px 8px;font-weight:bold" colspan="4">Gjithsej</td><td style="padding:6px 8px;font-weight:bold;text-align:right">${eur(total)}</td></tr></tbody></table>
<p>${esc(pay)}</p>
<p>Me respekt,<br>${sig.map(esc).join('<br>')}</p>
</body></html>`;
  return { subject, text, html, total };
}

export type DigestBusiness = {
  name: string; url: string;
  deadlines: { label: string; due: string; daysLeft: number; amount?: string }[];
  tasks: { label: string; count: number }[];
  overdueReceivables: string | null;
};

export function digestEmail(p: { fullName: string; date: string; businesses: DigestBusiness[]; settingsUrl: string }) {
  const soonest = Math.min(...p.businesses.flatMap((b) => b.deadlines.map((d) => d.daysLeft)));
  const subject = soonest < 0 ? 'Kontabilist: afate të kaluara' : soonest === 0 ? 'Kontabilist: afate sot' : `Kontabilist: afatet e ${soonest === 1 ? 'nesërme' : `${soonest} ditëve të ardhshme`}`;
  const when = (n: number) => n < 0 ? `kaloi ${-n} ditë më parë` : n === 0 ? 'sot' : n === 1 ? 'nesër' : `pas ${n} ditësh`;
  const text = [
    `Përshëndetje ${p.fullName},`, '', `Afatet dhe detyrat më ${dmy(p.date)}:`, '',
    ...p.businesses.flatMap((b) => [
      b.name,
      ...b.deadlines.map((d) => `  - ${d.label}: ${dmy(d.due)} (${when(d.daysLeft)})${d.amount ? `, ${eur(d.amount)}` : ''}`),
      ...b.tasks.map((t) => `  - ${t.label}: ${t.count}`),
      ...(b.overdueReceivables ? [`  - Borxhe të klientëve me afat të kaluar: ${eur(b.overdueReceivables)}`] : []),
      `  ${b.url}`, '',
    ]),
    `Këto njoftime i ndal te ${p.settingsUrl}`,
  ].join('\n');
  const html = `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#0f172a;line-height:1.5">
<p>Përshëndetje ${esc(p.fullName)},</p><p>Afatet dhe detyrat më ${dmy(p.date)}:</p>
${p.businesses.map((b) => `<h3 style="margin:16px 0 4px;font-size:15px"><a href="${esc(b.url)}" style="color:#1d4ed8">${esc(b.name)}</a></h3><ul style="margin:0;padding-left:18px">
${b.deadlines.map((d) => `<li><strong>${esc(d.label)}</strong>: ${dmy(d.due)} <span style="color:${d.daysLeft <= 0 ? '#b91c1c' : '#475569'}">(${when(d.daysLeft)})</span>${d.amount ? `, ${eur(d.amount)}` : ''}</li>`).join('')}
${b.tasks.map((t) => `<li>${esc(t.label)}: ${t.count}</li>`).join('')}
${b.overdueReceivables ? `<li>Borxhe të klientëve me afat të kaluar: ${eur(b.overdueReceivables)}</li>` : ''}</ul>`).join('\n')}
<p style="color:#64748b;font-size:12px;margin-top:24px">Këto njoftime i ndal te <a href="${esc(p.settingsUrl)}">cilësimet e njoftimeve</a>.</p>
</body></html>`;
  return { subject, text, html };
}

export function invitationEmail(p: { businessName: string; firmName: string; roleName: string; invitedBy: string; link: string; expiresAt: Date; existingUser: boolean }) {
  const until = dmy(p.expiresAt.toISOString().slice(0, 10));
  const action = p.existingUser ? 'Kyçuni me llogarinë tuaj dhe pranoni ftesën' : 'Krijoni fjalëkalimin dhe pranoni ftesën';
  const subject = `Ftesë për ${p.businessName} në Kontabilist`;
  const text = [
    'Përshëndetje,', '',
    `${p.invitedBy} (${p.firmName}) ju fton të keni qasje në ${p.businessName} si "${p.roleName}".`, '',
    `${action}:`, p.link, '',
    `Lidhja vlen deri më ${until} dhe mund të përdoret vetëm një herë.`,
    'Nëse nuk e prisnit këtë ftesë, mund ta injoroni këtë email.',
  ].join('\n');
  const html = `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#0f172a;line-height:1.5">
<p>Përshëndetje,</p>
<p><strong>${esc(p.invitedBy)}</strong> (${esc(p.firmName)}) ju fton të keni qasje në <strong>${esc(p.businessName)}</strong> si <strong>${esc(p.roleName)}</strong>.</p>
<p style="margin:24px 0"><a href="${esc(p.link)}" style="background:#1d4ed8;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold">${esc(action)}</a></p>
<p style="color:#475569">Lidhja vlen deri më ${until} dhe mund të përdoret vetëm një herë.<br>Nëse nuk e prisnit këtë ftesë, mund ta injoroni këtë email.</p>
</body></html>`;
  return { subject, text, html };
}

export const DEFAULT_INVOICE_MESSAGE = 'Ju dërgojmë bashkëngjitur faturën. Faleminderit për bashkëpunimin.';

/** Email-i me faturën si PDF bashkëngjitur. */
export function invoiceEmail(p: {
  partnerName: string; number: string; issueDate: string; dueDate: string | null; total: string; remaining: string; message?: string | null; sender: Sender;
}) {
  const subject = `Fatura ${p.number} · ${p.sender.name}`;
  const message = p.message?.trim() || DEFAULT_INVOICE_MESSAGE;
  const facts = [
    `Fatura: ${p.number}, e datës ${dmy(p.issueDate)}`,
    `Shuma: ${eur(p.total)}${p.remaining !== p.total ? ` (për pagesë ${eur(p.remaining)})` : ''}`,
    p.dueDate ? `Afati i pagesës: ${dmy(p.dueDate)}` : null,
  ].filter(Boolean) as string[];
  const pay = p.sender.ibans.length
    ? `Pagesa në llogarinë ${p.sender.ibans.map((b) => `${b.bank} ${b.iban}`).join(' ose ')}. Në përshkrim shënoni numrin e faturës.`
    : null;
  const sig = [p.sender.name, p.sender.nui ? `NUI ${p.sender.nui}` : null, [p.sender.address, p.sender.municipality].filter(Boolean).join(', ') || null].filter(Boolean) as string[];
  const text = [`I/E nderuar ${p.partnerName},`, '', message, '', ...facts, ...(pay ? ['', pay] : []), '', 'Me respekt,', ...sig].join('\n');
  const html = `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#0f172a;line-height:1.5">
<p>I/E nderuar ${esc(p.partnerName)},</p>
<p>${nl2br(message)}</p>
<p>${facts.map(esc).join('<br>')}</p>
${pay ? `<p>${esc(pay)}</p>` : ''}
<p>Me respekt,<br>${sig.map(esc).join('<br>')}</p>
</body></html>`;
  return { subject, text, html };
}

export function creditNoteEmail(p: {
  partnerName: string; title: string; number: string; invoiceNumber: string; issueDate: string; total: string; message?: string | null; sender: Sender;
}) {
  const subject = `${p.title} ${p.number} · ${p.sender.name}`;
  const message = p.message?.trim() || `Ju dërgojmë bashkëngjitur dokumentin "${p.title}" për faturën ${p.invoiceNumber}.`;
  const facts = [`Dokumenti: ${p.title} ${p.number}, i datës ${dmy(p.issueDate)}`, `Për faturën: ${p.invoiceNumber}`, `Shuma: -${eur(p.total)}`];
  const sig = [p.sender.name, p.sender.nui ? `NUI ${p.sender.nui}` : null, [p.sender.address, p.sender.municipality].filter(Boolean).join(', ') || null].filter(Boolean) as string[];
  const text = [`I/E nderuar ${p.partnerName},`, '', message, '', ...facts, '', 'Me respekt,', ...sig].join('\n');
  const html = `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#0f172a;line-height:1.5">
<p>I/E nderuar ${esc(p.partnerName)},</p>
<p>${nl2br(message)}</p>
<p>${facts.map(esc).join('<br>')}</p>
<p>Me respekt,<br>${sig.map(esc).join('<br>')}</p>
</body></html>`;
  return { subject, text, html };
}

/** Njoftimi te klienti për dokumentet që i kërkon zyra, me lidhjen e portalit. */
export function documentRequestEmail(p: {
  recipientName: string; businessName: string; firmName: string; link: string;
  requests: { title: string; dueDate: string | null; note: string | null }[];
}) {
  const subject = `${p.firmName}: ${p.requests.length === 1 ? 'kërkohet një dokument' : `kërkohen ${p.requests.length} dokumente`} për ${p.businessName}`;
  const items = p.requests.map((r) => `• ${r.title}${r.dueDate ? ` (deri më ${dmy(r.dueDate)})` : ''}${r.note ? ` · ${r.note}` : ''}`);
  const text = [`Përshëndetje ${p.recipientName},`, '', `Për kontabilitetin e ${p.businessName} na duhen:`, '', ...items, '', `Ngarkojini në portal (edhe si foto nga telefoni): ${p.link}`, '', 'Faleminderit,', p.firmName].join('\n');
  const html = `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#0f172a;line-height:1.5">
<p>Përshëndetje ${esc(p.recipientName)},</p>
<p>Për kontabilitetin e <b>${esc(p.businessName)}</b> na duhen:</p>
<ul>${p.requests.map((r) => `<li>${esc(r.title)}${r.dueDate ? ` <span style="color:#64748b">(deri më ${dmy(r.dueDate)})</span>` : ''}${r.note ? `<br><span style="color:#475569">${esc(r.note)}</span>` : ''}</li>`).join('')}</ul>
<p><a href="${esc(p.link)}" style="display:inline-block;background:#1d4ed8;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none">Ngarko dokumentet</a></p>
<p style="color:#64748b">Mund t'i ngarkoni edhe si foto nga telefoni.</p>
<p>Faleminderit,<br>${esc(p.firmName)}</p>
</body></html>`;
  return { subject, text, html };
}
