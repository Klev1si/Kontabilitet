'use client';

import { useEffect, useState } from 'react';
import { DeadlineCalendar } from '@/components/deadline-calendar';
import { TopBar } from '@/components/top-bar';
import { api, type Me } from '@/lib/api';

/** Kalendari i zyrës: afatet e të gjitha bizneseve në një vend. */
export default function OfficeCalendarPage() {
  const [me, setMe] = useState<Me>();
  useEffect(() => { api<Me>('/auth/me').then(setMe, () => undefined); }, []);
  return (
    <>
      <TopBar me={me} title="Kalendari" />
      <main className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
        <div>
          <h1 className="text-2xl font-semibold">Kalendari i afateve</h1>
          <p className="text-sm text-slate-600">Afatet e të gjitha bizneseve tuaja: deklaratat në ATK, pagat, këstet, dokumentet e kërkuara, faturat që skadojnë dhe afatet e veta.</p>
        </div>
        <DeadlineCalendar />
      </main>
    </>
  );
}
