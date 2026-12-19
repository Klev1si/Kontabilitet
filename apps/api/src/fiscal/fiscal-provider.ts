export function atkErrorText(json: Record<string, unknown>, status: number): string {
  const pick = json.error ?? json.message ?? json.errors ?? (Object.keys(json).length ? json : undefined);
  if (pick === undefined || pick === null || pick === '') return `HTTP ${status}`;
  if (typeof pick === 'string') return pick;
  if (typeof pick === 'object') {
    const o = pick as Record<string, unknown>;
    if (typeof o.message === 'string') return o.code !== undefined ? `${o.message} (${String(o.code)})` : o.message;
    return JSON.stringify(pick).slice(0, 500);
  }
  return String(pick);
}
