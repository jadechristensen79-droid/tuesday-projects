import { useState } from 'react';
import type { User } from '../../shared/types';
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
  async function patch(u: User, changes: Partial<User>) {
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
        <thead><tr><th className="c-name">Name</th><th className="c-email">Email</th><th>Role</th><th className="c-act" /></tr></thead>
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
    </div>
  );
}
