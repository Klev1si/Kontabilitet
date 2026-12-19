'use client';

import { createContext, useContext } from 'react';
import type { Business } from '@/lib/api';

export const BusinessCtx = createContext<Business | undefined>(undefined);
export const useBusiness = () => useContext(BusinessCtx);

/**
 * A ka përdoruesi lejen në biznesin aktual. Butonat e veprimeve fshihen pa lejen përkatëse;
 * API-ja dhe baza i refuzojnë gjithsesi. Para se të ngarkohet biznesi kthen false.
 */
export function useCan() {
  const b = useContext(BusinessCtx);
  return (permission: string) => !!b?.access?.permissions.includes(permission);
}
