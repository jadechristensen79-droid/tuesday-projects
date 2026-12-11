import { useEffect, useState } from 'react';
import { LIMITS, type Status, type Task, type Update, type User } from '../../shared/types';
import { api } from '../api';
import { fmtDateTime } from '../dates';
import { DateCell, EditableText, OwnerCell, PriorityCell, StatusCell, avatarColour, initials } from './cells';

interface Props {
  task: Task; statuses: Status[]; users: User[];
  onPatch: (changes: Partial<Task>) => void; onClose: () => void; onError: (m: string) => void;
}

export default function TaskPanel({ task, statuses, users, onPatch, onClose, onError }: Props) {
  const [notes, setNotes] = useState(task.notes);
  const [updates, setUpdates] = useState<Update[] | null>(null);
  const [draft, setDraft] = useState('');
  const userName = (email: string) => users.find((u) => u.email.toLowerCase() === email.toLowerCase())?.name ?? email;

  useEffect(() => setNotes(task.notes), [task.id, task.notes]);
  useEffect(() => { setUpdates(null); api.updates(task.id).then(setUpdates).catch((e) => onError(e.message)); }, [task.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [onClose]);

  async function post() {
    const text = draft.trim(); if (!text) return;
    try { const u = await api.postUpdate(task.id, text); setUpdates((us) => [u, ...(us ?? [])]); setDraft(''); }
    catch (e) { onError((e as Error).message); }
  }

  return (
    <aside className="panel" aria-label="Task details">
      <div className="panel-head">
        <EditableText className="panel-title" value={task.name} onSave={(name) => onPatch({ name })} />
        <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
      </div>
      <dl className="panel-fields">
        <dt>Owner</dt><dd><OwnerCell users={users} value={task.owner_email} onChange={(owner_email) => onPatch({ owner_email })} /></dd>
        <dt>Status</dt><dd><StatusCell statuses={statuses} value={task.status_id} onChange={(status_id) => onPatch({ status_id })} /></dd>
        <dt>Priority</dt><dd><PriorityCell value={task.priority} onChange={(priority) => onPatch({ priority })} /></dd>
        <dt>Start date</dt><dd><DateCell value={task.start_date} max={task.due_date} onChange={(start_date) => onPatch({ start_date })} /></dd>
        <dt>Due date</dt><dd><DateCell value={task.due_date} min={task.start_date} onChange={(due_date) => onPatch({ due_date })} /></dd>
      </dl>
      <h3>Notes</h3>
      <textarea className="notes" value={notes} maxLength={LIMITS.notes} rows={5} placeholder="Add notes…"
        onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== task.notes && onPatch({ notes })} />
      <div className="counter">{notes.length}/{LIMITS.notes}</div>
      <h3>Updates</h3>
      <textarea className="notes" value={draft} maxLength={LIMITS.update} rows={3} placeholder="Write an update…"
        onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) post(); }} />
      <div className="row-end"><span className="counter">Ctrl+Enter to post</span><button className="btn" disabled={!draft.trim()} onClick={post}>Post update</button></div>
      <ul className="updates">
        {updates === null && <li className="muted">Loading…</li>}
        {updates?.length === 0 && <li className="muted">No updates yet.</li>}
        {updates?.map((u) => (
          <li key={u.id}>
            <div className="update-head">
              <span className="avatar sm" style={{ background: avatarColour(u.author_email) }}>{initials(userName(u.author_email))}</span>
              <strong>{userName(u.author_email)}</strong><span className="muted">{fmtDateTime(u.created_at)}</span>
            </div>
            <p>{u.text}</p>
          </li>
        ))}
      </ul>
    </aside>
  );
}
