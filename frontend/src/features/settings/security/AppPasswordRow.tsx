/**
 * @file AppPasswordRow.tsx
 * @description One row of the devices and app passwords list (Frameer's settings kit `Row`): name, what it is (a phone or a WebDAV password), when it was last used, Rename (the row turns into the name field in place) and Revoke.
 * Used by: AppPasswordsSettings.
 */
import { useId, useState, type FormEvent } from 'react';
import { FIELD, ROW_BUTTON, Row, SAVE_BUTTON } from '@frameer/settings';
import type { AppPassword } from '@/api/appPasswordsApi';
import { relativeTime } from '@/lib/format';

interface AppPasswordRowProps {
  password: AppPassword;
  onRename: (password: AppPassword, name: string) => Promise<void>;
  onRevoke: (password: AppPassword) => void;
}

export function AppPasswordRow({ password, onRename, onRevoke }: AppPasswordRowProps) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(password.name);
  const fieldId = useId();
  const isDevice = password.kind === 'device';
  const detail = [password.model, password.platform].filter(Boolean).join(', ');

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    if (trimmed !== password.name) await onRename(password, trimmed);
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="px-3.5 py-2.5 max-sm:px-3">
        <form onSubmit={(event) => void save(event)} className="space-y-1">
          <label htmlFor={fieldId} className="block text-[12.5px] font-medium text-[var(--ink-2)]">
            New name
          </label>
          <div className="flex items-center gap-2 max-sm:flex-wrap">
            <input id={fieldId} className={FIELD} maxLength={100} value={name} onChange={(event) => setName(event.target.value)} />
            <button type="submit" className={SAVE_BUTTON} disabled={!name.trim()}>
              Save
            </button>
            <button type="button" className={ROW_BUTTON} onClick={() => { setName(password.name); setEditing(false); }}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <Row
      line={isDevice ? 'smartphone' : 'key'}
      label={<span title={password.name}>{password.name}</span>}
      hint={isDevice ? `Phone${detail ? `, ${detail}` : ''}` : 'WebDAV password'}
      value={password.lastUsed ? `Used ${relativeTime(password.lastUsed)}` : 'Never used'}
      control={
        <span className="flex flex-none items-center gap-1.5">
          <button type="button" aria-label={`Rename ${password.name}`} onClick={() => setEditing(true)} className={ROW_BUTTON}>
            Rename
          </button>
          <button type="button" aria-label={`Revoke ${password.name}`} onClick={() => onRevoke(password)} className={`${ROW_BUTTON} text-[var(--hue-red-ink)]`}>
            Revoke
          </button>
        </span>
      }
      testId="app-password-row"
    />
  );
}
