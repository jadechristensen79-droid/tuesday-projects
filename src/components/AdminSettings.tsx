import { useEffect, useState } from 'react';
import type { NotificationLog, User } from '../../shared/types';
import { fmtDateTime } from '../dates';
import { api } from '../api';
import { EditableText, avatarColour, initials } from './cells';

interface Props { me: User; users: User[]; setUsers: (u: User[]) => void; onError: (m: string) => void }

export default function AdminSettings({ me, users, setUsers, onError }: Props) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<User['role']>('member');
  const sorted = (us: User[]) => [...us].sort((a, b) => a.name.localeCompare(b.name));
  const isMe = (u: User) => u.email.toLowerCase() === me.email.toLowerCase();

  async function run<T>(fn: () => Promise<T>) { try { return await fn(); } catch (e) { onError((e as Error).message); } }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const u = await run(() => api.addUser({ email: email.trim(), name: name.trim(), role }));
    if (u) { setUsers(sorted([...users, u])); setEmail(''); setName(''); setRole('member'); }
  }
  async function patch(u: User, changes: Omit<Partial<User>, 'reminders_enabled'> & { reminders_enabled?: boolean }) {
    const r = await run(() => api.updateUser({ email: u.email, ...changes }));
    if (r) setUsers(sorted(users.map((x) => (x.email === u.email ? r : x))));
  }
  async function remove(u: User) {
    if (!confirm(`Remove ${u.name}? Their tasks become unassigned and they lose access.`)) return;
    if (await run(() => api.removeUser(u.email))) setUsers(users.filter((x) => x.email !== u.email));
  }

  return (
    <div className="board admin">
      <header className="board-head"><span className="board-title">Admin settings</span></header>
      <h2>Users ({users.length})</h2>
      <p className="muted">Only these emails can open Tuesday Projects. Cloudflare Access must allow the same addresses.</p>
      <table className="grid users" style={{ ['--gc' as string]: '#3d5afe' }}>
        <thead><tr><th className="c-name">Name</th><th className="c-email">Email</th><th>Role</th><th className="c-rem">Reminders</th><th className="c-act" /></tr></thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.email}>
              <td className="c-name">
                <span className="avatar sm" style={{ background: avatarColour(u.email), marginRight: 8 }}>{initials(u.name)}</span>
                <EditableText value={u.name} maxLength={100} onSave={(n) => patch(u, { name: n })} />
              </td>
              <td className="c-email">{u.email}{isMe(u) && <span className="muted"> (you)</span>}</td>
              <td><select value={u.role} disabled={isMe(u)} onChange={(e) => patch(u, { role: e.target.value as User['role'] })}>
                <option value="member">Member</option><option value="admin">Admin</option></select></td>
              <td className="c-rem"><label><input type="checkbox" checked={u.reminders_enabled !== 0} onChange={(e) => patch(u, { reminders_enabled: e.target.checked })} /> {u.reminders_enabled !== 0 ? 'On' : 'Off'}</label></td>
              <td className="c-act">{!isMe(u) && <button className="icon-btn" aria-label={`Remove ${u.name}`} title="Remove user" onClick={() => remove(u)}>🗑</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <form className="add-user" onSubmit={add}>
        <input required placeholder="Name" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        <input required type="email" placeholder="Email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
        <select value={role} onChange={(e) => setRole(e.target.value as User['role'])}><option value="member">Member</option><option value="admin">Admin</option></select>
        <button className="btn">Add user</button>
      </form>
      <EmailSettings onError={onError} />
    </div>
  );
}

function EmailSettings({ onError }: { onError: (m: string) => void }) {
  const [cfg, setCfg] = useState<{ mode: 'live' | 'stub'; from: string | null; appUrl: string | null; log: NotificationLog[] } | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const load = () => api.emailAdmin().then(setCfg).catch((e) => onError(e.message));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function act(fn: () => Promise<string>) { try { setNote(await fn()); load(); } catch (e) { onError((e as Error).message); } }
  if (!cfg) return null;
  return (
    <section className="email-admin">
      <h2>Email reminders</h2>
      <p className={'mode ' + cfg.mode}>
        {cfg.mode === 'live' ? 'Live: emails are sent.' : 'Stub mode: emails are recorded in the log below but not sent.'}
        {' '}From: {cfg.from || <em>not set</em>} · Links point to: {cfg.appUrl || <em>not set</em>}
      </p>
      <p className="muted small">Each user gets a 7:30am weekday email listing their overdue tasks and tasks due by the next working day (skipped if there are none). Everyone opted in gets a summary each Monday.</p>
      <div className="row-start">
        <button className="btn" onClick={() => act(async () => `Test email: ${(await api.testEmail()).status}`)}>Send test email to me</button>
        <button className="btn secondary" onClick={() => act(async () => { const r = await api.runDaily(); return `Ran daily job for ${r.today}: ${r.daily} reminders, ${r.weekly} weekly summaries, ${r.automations} due-date automations`; })}>Run daily job now</button>
        {note && <span className="muted small">{note}</span>}
      </div>
      <h3>Notification log (latest 100)</h3>
      {!cfg.log.length ? <div className="muted small">Nothing yet.</div> : (
        <table className="log">
          <thead><tr><th>When</th><th>Type</th><th>To</th><th>Subject</th><th>Result</th></tr></thead>
          <tbody>
            {cfg.log.map((l) => [
              <tr key={l.id} onClick={() => setOpen(open === l.id ? null : l.id)} className="log-row">
                <td>{fmtDateTime(l.created_at)}</td><td>{l.kind}</td><td>{l.to_email}</td><td>{l.subject}</td>
                <td><span className={'res ' + l.status}>{l.status}</span>{l.error && <span className="muted small"> {l.error}</span>}</td>
              </tr>,
              open === l.id && <tr key={l.id + 'b'}><td colSpan={5}><iframe className="preview" title="Email preview" sandbox="" srcDoc={l.body_html} /></td></tr>,
            ])}
          </tbody>
        </table>
      )}
    </section>
  );
}
