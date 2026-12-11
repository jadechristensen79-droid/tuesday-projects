import { useEffect, useRef, useState } from 'react';
import type { Priority, Status, User } from '../../shared/types';
import { fmtDate } from '../dates';

export function EditableText({ value, onSave, maxLength = 200, className = '', placeholder = '' }:
  { value: string; onSave: (v: string) => void; maxLength?: number; className?: string; placeholder?: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => { setEditing(false); const v = draft.trim(); if (v && v !== value) onSave(v); else setDraft(value); };
  if (!editing) return <span className={'editable ' + className} tabIndex={0} onClick={() => setEditing(true)}
    onKeyDown={(e) => e.key === 'Enter' && setEditing(true)}>{value || <span className="muted">{placeholder}</span>}</span>;
  return <input autoFocus className={'editable-input ' + className} value={draft} maxLength={maxLength}
    onChange={(e) => setDraft(e.target.value)} onBlur={commit}
    onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') { setDraft(value); setEditing(false); } }} />;
}

/** Closes on outside click or Escape. */
function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown); document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return { open, setOpen, ref };
}

export function StatusCell({ statuses, value, onChange }: { statuses: Status[]; value: number | null; onChange: (id: number | null) => void }) {
  const { open, setOpen, ref } = usePopover();
  const s = statuses.find((x) => x.id === value);
  return (
    <div className="pop-wrap" ref={ref}>
      <button className="pill" style={{ background: s?.colour ?? '#c4c4c4' }} onClick={() => setOpen(!open)}>{s?.label ?? '—'}</button>
      {open && (
        <div className="popover">
          {statuses.map((x) => (
            <button key={x.id} className="pill" style={{ background: x.colour }} onClick={() => { setOpen(false); if (x.id !== value) onChange(x.id); }}>{x.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}

const PRIORITY_COLOURS: Record<Priority, string> = { High: '#401694', Medium: '#5559df', Low: '#579bfc' };

export function PriorityCell({ value, onChange }: { value: Priority | null; onChange: (p: Priority | null) => void }) {
  const { open, setOpen, ref } = usePopover();
  return (
    <div className="pop-wrap" ref={ref}>
      <button className="pill" style={{ background: value ? PRIORITY_COLOURS[value] : '#c4c4c4' }} onClick={() => setOpen(!open)}>{value ?? '—'}</button>
      {open && (
        <div className="popover">
          {(['High', 'Medium', 'Low'] as Priority[]).map((p) => (
            <button key={p} className="pill" style={{ background: PRIORITY_COLOURS[p] }} onClick={() => { setOpen(false); onChange(p); }}>{p}</button>
          ))}
          <button className="pill" style={{ background: '#c4c4c4' }} onClick={() => { setOpen(false); onChange(null); }}>Clear</button>
        </div>
      )}
    </div>
  );
}

export function OwnerCell({ users, value, onChange }: { users: User[]; value: string | null; onChange: (e: string | null) => void }) {
  const u = users.find((x) => x.email.toLowerCase() === value?.toLowerCase());
  return (
    <label className="owner" title={u?.email ?? 'Unassigned'}>
      <span className="avatar" style={{ background: u ? avatarColour(u.email) : '#d0d4e4' }}>{u ? initials(u.name) : '?'}</span>
      <select value={u?.email ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">Unassigned</option>
        {users.map((x) => <option key={x.email} value={x.email}>{x.name}</option>)}
      </select>
    </label>
  );
}

export function DateCell({ value, onChange, overdue = false, min, max }:
  { value: string | null; onChange: (d: string | null) => void; overdue?: boolean; min?: string | null; max?: string | null }) {
  const [editing, setEditing] = useState(false);
  if (!editing) return <button className={'date' + (overdue ? ' overdue' : '')} onClick={() => setEditing(true)}>{fmtDate(value) || <span className="muted">—</span>}</button>;
  return <input type="date" autoFocus className="date-input" defaultValue={value ?? ''} min={min ?? undefined} max={max ?? undefined}
    onBlur={(e) => { setEditing(false); const v = e.target.value || null; if (v !== value) onChange(v); }}
    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEditing(false); }} />;
}

export const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
export function avatarColour(seed: string) {
  let h = 0; for (const c of seed) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 55% 50%)`;
}
