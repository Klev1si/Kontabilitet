'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { EMAIL_STATUS, type Email } from '@/lib/reminders';

export default function EmailPage() {
  const { businessId, emailId } = useParams<{ businessId: string; emailId: string }>();
  const [e, setE] = useState<Email>();
  const [error, setError] = useState<string>();
  useEffect(() => { api<Email>(`/businesses/${businessId}/emails/${emailId}`).then(setE, (x) => setError(x.message)); }, [businessId, emailId]);

  if (!e) return error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : <p className="text-sm text-slate-500">Duke ngarkuar…</p>;
  const st = EMAIL_STATUS[e.status];
  return (
    <div className="space-y-4">
      <Link className="text-sm text-slate-600 hover:underline" href={`/b/${businessId}/reminders?tab=emails`}>← Email-et</Link>
      <div className="card space-y-1 text-sm">
        <h1 className="text-lg font-semibold">{e.subject}</h1>
        <p><span className="text-slate-500">Për:</span> {e.to}{e.replyTo && <> · <span className="text-slate-500">përgjigjet te:</span> {e.replyTo}</>}</p>
        <p>
          <span className="text-slate-500">Krijuar:</span> {new Date(e.createdAt).toLocaleString('sq-AL')}
          {e.sentAt && e.status === 'sent' && <> · <span className="text-slate-500">dërguar:</span> {new Date(e.sentAt).toLocaleString('sq-AL')}</>}
          {' '}<span className={`rounded px-1.5 text-xs ${st.cls}`}>{st.label}</span>
        </p>
        {e.error && <p className="text-red-700">{e.error}</p>}
      </div>
      {/* Pa skripte dhe pa qasje në faqe: vetëm pamja e email-it */}
      <iframe title="Email-i" sandbox="" srcDoc={e.html} className="h-[560px] w-full rounded-md border border-slate-200 bg-white" />
    </div>
  );
}
