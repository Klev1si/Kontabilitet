'use client';

import { useState } from 'react';

export function PasswordField({ name, label, fresh = false }: { name: string; label: string; fresh?: boolean }) {
  const [visible, setVisible] = useState(false);
  return (
    <div>
      <label className="label" htmlFor={name}>{label}</label>
      <div className="relative">
        <input className="input pr-20" id={name} name={name} type={visible ? 'text' : 'password'}
          minLength={fresh ? 12 : undefined} maxLength={200} required
          autoComplete={fresh ? 'new-password' : 'current-password'} />
        <button className="absolute inset-y-0 right-0 px-3 text-sm text-blue-700" type="button"
          aria-controls={name} aria-pressed={visible} onClick={() => setVisible(v => !v)}>
          {visible ? 'Fshih' : 'Shfaq'}
        </button>
      </div>
    </div>
  );
}
