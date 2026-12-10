import { useEffect, useState } from 'react';
import type { Board, User } from '../shared/types';
import { api } from './api';
import AdminSettings from './components/AdminSettings';
import BoardView from './components/BoardView';
import MyWork from './components/MyWork';
import Dashboard from './components/Dashboard';

/** Routes live in the URL hash: #my-work, #dashboard, #admin, #board/3, #board/3/task/12 */
type Route = { kind: 'board'; id: number; task: number | null } | { kind: 'my-work' } | { kind: 'dashboard' } | { kind: 'admin' } | { kind: 'none' };

function parse(hash: string): Route {
  const h = hash.replace(/^#\/?/, '');
  if (h === 'my-work') return { kind: 'my-work' };
  if (h === 'admin') return { kind: 'admin' };
  if (h === 'dashboard') return { kind: 'dashboard' };
  const m = h.match(/^board\/(\d+)(?:\/task\/(\d+))?$/);
  return m ? { kind: 'board', id: Number(m[1]), task: m[2] ? Number(m[2]) : null } : { kind: 'none' };
}
const go = (h: string) => { location.hash = h; };
/** Phone-width screens open on My Work and use a drawer menu. Matches the 700px breakpoint in styles.css. */
const isPhone = () => window.matchMedia('(max-width: 700px)').matches;

export default function App() {
  const [me, setMe] = useState<User | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [boards, setBoards] = useState<Board[]>([]);
  const [route, setRoute] = useState<Route>(() => parse(location.hash));
  const [newName, setNewName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const on = () => { setRoute(parse(location.hash)); setMenuOpen(false); };
    window.addEventListener('hashchange', on); return () => window.removeEventListener('hashchange', on);
  }, []);
  useEffect(() => {
    Promise.all([api.me(), api.users(), api.boards()])
      .then(([m, u, b]) => { setMe(m); setUsers(u); setBoards(b); if (parse(location.hash).kind === 'none') go(b[0] && !isPhone() ? `board/${b[0].id}` : 'my-work'); })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => { if (!error) return; const t = setTimeout(() => setError(null), 5000); return () => clearTimeout(t); }, [error]);

  async function createBoard() {
    const name = newName?.trim(); setNewName(null);
    if (!name) return;
    try { const b = await api.createBoard(name); setBoards((bs) => [...bs, b].sort((a, c) => a.name.localeCompare(c.name))); go(`board/${b.id}`); }
    catch (e) { setError((e as Error).message); }
  }

  if (!me) return <div className="splash">{error ?? 'Loading…'}</div>;
  const active = (k: string) => 'side-item' + (k ? ' active' : '');
  const title = route.kind === 'board' ? boards.find((b) => b.id === route.id)?.name ?? ''
    : { 'my-work': 'My Work', dashboard: 'Dashboard', admin: 'Admin settings', none: '' }[route.kind];

  return (
    <div className={'app' + (menuOpen ? ' menu-open' : '')}>
      <header className="topbar">
        <button className="menu-btn" aria-label="Open menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>☰</button>
        <span className="topbar-title">{title}</span>
        {route.kind !== 'my-work' && <button className="topbar-link" onClick={() => go('my-work')}>My Work</button>}
      </header>
      <div className="scrim" onClick={() => setMenuOpen(false)} aria-hidden="true" />
      <aside className="sidebar" aria-label="Menu" onClick={(e) => { if ((e.target as HTMLElement).closest('.side-item')) setMenuOpen(false); }}>
        <div className="brand">Tuesday Projects</div>
        <button className={active(route.kind === 'my-work' ? 'y' : '')} onClick={() => go('my-work')}>My Work</button>
        <button className={active(route.kind === 'dashboard' ? 'y' : '')} onClick={() => go('dashboard')}>Dashboard</button>
        <div className="side-sep" />
        <div className="side-label">Boards</div>
        <nav>
          {boards.map((b) => (
            <button key={b.id} className={active(route.kind === 'board' && route.id === b.id ? 'y' : '')} onClick={() => go(`board/${b.id}`)}>{b.name}</button>
          ))}
        </nav>
        {newName === null
          ? <button className="side-add" onClick={() => setNewName('')}>+ New board</button>
          : <input autoFocus className="side-input" placeholder="Board name" maxLength={200} value={newName}
              onChange={(e) => setNewName(e.target.value)} onBlur={createBoard}
              onKeyDown={(e) => { if (e.key === 'Enter') createBoard(); if (e.key === 'Escape') setNewName(null); }} />}
        <div className="side-foot">
          {me.role === 'admin' && <button className={active(route.kind === 'admin' ? 'y' : '')} onClick={() => go('admin')}>Admin settings</button>}
          <div className="side-user" title={me.email}>{me.name}{me.role === 'admin' && <span className="badge">admin</span>}
            <label className="side-pref"><input type="checkbox" checked={me.reminders_enabled !== 0}
              onChange={(e) => api.updateMe({ reminders_enabled: e.target.checked }).then((u) => { setMe(u); setUsers((us) => us.map((x) => (x.email === u.email ? u : x))); }).catch((err) => setError(err.message))} /> Email reminders</label>
          </div>
        </div>
      </aside>
      <main className="main">
        {route.kind === 'board' && (
          <BoardView key={`${route.id}/${route.task}`} boardId={route.id} initialTask={route.task} me={me} users={users} onError={setError}
            onBoardChanged={(b) => setBoards((bs) => bs.map((x) => (x.id === b.id ? b : x)))}
            onBoardDeleted={(id) => { const rest = boards.filter((x) => x.id !== id); setBoards(rest); go(rest[0] ? `board/${rest[0].id}` : 'my-work'); }} />
        )}
        {route.kind === 'my-work' && <MyWork me={me} onError={setError} onOpenTask={(b, t) => go(`board/${b}/task/${t}`)} />}
        {route.kind === 'dashboard' && (
          <div className="board"><header className="board-head"><span className="board-title">Dashboard</span><span className="board-desc">All boards</span></header>
            <Dashboard boards={boards} users={users} onError={setError} /></div>
        )}
        {route.kind === 'admin' && (me.role === 'admin'
          ? <AdminSettings me={me} users={users} setUsers={setUsers} onError={setError} />
          : <div className="empty">Admins only.</div>)}
        {route.kind === 'none' && <div className="empty">Create a board to get started.</div>}
      </main>
      {error && <div className="toast" role="alert" onClick={() => setError(null)}>{error}</div>}
    </div>
  );
}
