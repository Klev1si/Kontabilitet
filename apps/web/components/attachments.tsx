'use client';

import { useEffect, useRef, useState } from 'react';
import { useCan } from '@/components/business-context';
import { api } from '@/lib/api';

export type AttachmentEntity = 'invoice' | 'asset' | 'declaration' | 'cash_document' | 'journal_entry' | 'customs' | 'credit_note';
type Attachment = { id: string; fileName: string; mimeType: string; size: number; createdAt: string; uploadedBy: string };

const WRITE: Record<AttachmentEntity, string> = {
  invoice: 'invoices.create', credit_note: 'invoices.issue', customs: 'invoices.issue', asset: 'assets.manage',
  declaration: 'journal.post', cash_document: 'cash.manage', journal_entry: 'journal.create',
};
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`);
const when = (iso: string) => new Intl.DateTimeFormat('sq-AL', { timeZone: 'Europe/Belgrade', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

/** Dokumentet e bashkëngjitura (fatura e skanuar, kontrata, konfirmimi i EDI-së...): ngarkimi, hapja dhe fshirja. */
export function Attachments({ businessId, entity, entityId, title = 'Dokumentet e bashkëngjitura', compact = false }: {
  businessId: string; entity: AttachmentEntity; entityId: string; title?: string; compact?: boolean;
}) {
  const can = useCan();
  const [list, setList] = useState<Attachment[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const base = `/businesses/${businessId}/attachments`;

  const load = () => api<Attachment[]>(`${base}?entity=${entity}&entityId=${entityId}`).then(setList, (e) => setError(e.message));
  useEffect(() => { load(); }, [businessId, entity, entityId]); // eslint-disable-line react-hooks/exhaustive-deps

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    setError(undefined);
    try {
      for (const f of Array.from(files)) {
        const fd = new FormData();
        fd.append('file', f);
        await api(`${base}?entity=${entity}&entityId=${entityId}`, { method: 'POST', body: fd });
      }
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  const remove = async (a: Attachment) => {
    if (!confirm(`Të fshihet "${a.fileName}"? Gjurma e fshirjes mbetet në historik.`)) return;
    await api(`${base}/${a.id}`, { method: 'DELETE' }).then(load, (e) => setError(e.message));
  };
  const writable = can(WRITE[entity]);

  return (
    <div className={compact ? 'space-y-2' : 'card space-y-3'}>
      <div className="flex items-center justify-between gap-2">
        <h2 className={compact ? 'text-sm font-medium text-slate-600' : 'font-medium'}>{title}{list && list.length > 0 && <span className="ml-1 text-slate-400">({list.length})</span>}</h2>
        {writable && (
          <>
            <input ref={input} type="file" multiple className="hidden" accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.docx,.doc,.csv,.txt,.xml"
              onChange={(e) => upload(e.target.files)} />
            <button className="btn-secondary" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Duke ngarkuar…' : 'Shto skedar'}</button>
          </>
        )}
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {list && list.length === 0 && <p className="text-sm text-slate-500">Asnjë dokument. {writable && 'PDF, foto, Excel ose Word deri në 20 MB.'}</p>}
      {list && list.length > 0 && (
        <ul className="divide-y divide-slate-100 text-sm">
          {list.map((a) => (
            <li key={a.id} className="flex items-center gap-3 py-1.5">
              <a className="truncate text-blue-700 hover:underline" href={`/api${base}/${a.id}?inline=1`} target="_blank" rel="noreferrer">{a.fileName}</a>
              <span className="shrink-0 text-xs text-slate-500">{size(a.size)} · {a.uploadedBy} · {when(a.createdAt)}</span>
              <span className="flex-1" />
              <a className="text-xs text-slate-600 hover:underline" href={`/api${base}/${a.id}`} download>Shkarko</a>
              {writable && <button className="text-xs text-red-700 hover:underline" onClick={() => remove(a)}>Fshi</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
