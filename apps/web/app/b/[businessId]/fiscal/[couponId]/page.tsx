'use client';

import { Suspense } from 'react';
import { useParams } from 'next/navigation';
import { Receipt } from './receipt';

export default function ReceiptPage() {
  const { couponId } = useParams<{ couponId: string }>();
  return (
    <Suspense>
      <Receipt key={couponId} />
    </Suspense>
  );
}
