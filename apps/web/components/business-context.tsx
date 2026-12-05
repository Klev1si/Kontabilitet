'use client';

import { createContext, useContext } from 'react';
import type { Business } from '@/lib/api';

export const BusinessCtx = createContext<Business | undefined>(undefined);
export const useBusiness = () => useContext(BusinessCtx);
