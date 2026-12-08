'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { ProjectRow } from '@/lib/projects';

export type ProjectOption = Pick<ProjectRow, 'id' | 'code' | 'name' | 'status'>;

/** Projektet e biznesit për zgjedhje në rreshta; aktivët, plus ata që janë tashmë të zgjedhur. */
export function useProjects(businessId: string) {
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  useEffect(() => {
    api<ProjectRow[]>(`/businesses/${businessId}/projects`).then((p) => setProjects(p), () => undefined);
  }, [businessId]);
  return projects;
}

export function ProjectSelect({ projects, value, onChange, label, className = 'input' }: {
  projects: ProjectOption[]; value: string; onChange: (id: string) => void; label: string; className?: string;
}) {
  return (
    <select className={className} value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">—</option>
      {projects.filter((p) => p.status === 'active' || p.id === value).map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
    </select>
  );
}
