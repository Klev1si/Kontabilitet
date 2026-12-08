'use client';

import { useParams } from 'next/navigation';
import { DeadlineCalendar } from '@/components/deadline-calendar';

export default function BusinessCalendarPage() {
  const { businessId } = useParams<{ businessId: string }>();
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Kalendari</h1>
        <p className="text-sm text-slate-600">Afatet ligjore, dokumentet që kërkon zyra, faturat që skadojnë dhe afatet e veta (qiraja, licencat, sigurimet).</p>
      </div>
      <DeadlineCalendar businessId={businessId} />
    </div>
  );
}
