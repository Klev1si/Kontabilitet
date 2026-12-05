export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public issues?: { path: string; message: string }[],
  ) {
    super(message);
  }
}

/** Thirrje drejt API-së përmes `/api` (rewrite në next.config.ts). */
export async function api<T = unknown>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(`/api${path}`, {
    ...rest,
    credentials: 'include',
    headers: { ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...rest.headers },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && typeof window !== 'undefined' && !path.startsWith('/auth/')) {
      window.location.href = '/login';
    }
    const issues = body.issues as { path: string; message: string }[] | undefined;
    const msg = issues?.length ? issues.map((i) => `${i.path}: ${i.message}`).join('; ') : body.message;
    throw new ApiError(res.status, msg ?? 'Diçka shkoi keq', issues);
  }
  return body as T;
}

export const eur = (v: string | number) =>
  new Intl.NumberFormat('sq-XK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v));

export type Account = { id: string; code: string; name: string; type: string; isPostable: boolean; isActive: boolean };
export type Business = {
  id: string;
  name: string;
  nui: string | null;
  categoryKey: string;
  vatRegistered: boolean;
  access?: { role: string; permissions: string[] };
};
export type Category = { key: string; name: string; requiresFiscalization: boolean };
export type EntrySummary = {
  id: string;
  number: number | null;
  date: string;
  description: string;
  status: 'draft' | 'posted';
  source: string;
  reversalOf: string | null;
  total: string;
};
export type Me = { id: string; email: string; fullName: string; firms: { id: string; name: string; role: string }[] };
