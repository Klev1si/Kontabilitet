'use client';

import { useEffect, useState } from 'react';
import { api } from './api';

export function useRegistration() {
  const [status, setStatus] = useState<'loading' | 'open' | 'closed' | 'error'>('loading');
  useEffect(() => {
    const controller = new AbortController();
    api<{ enabled: boolean }>('/auth/registration', { signal: controller.signal, cache: 'no-store' })
      .then(({ enabled }) => { if (!controller.signal.aborted) setStatus(enabled === true ? 'open' : 'closed'); })
      .catch(() => { if (!controller.signal.aborted) setStatus('error'); });
    return () => controller.abort();
  }, []);
  return status;
}
