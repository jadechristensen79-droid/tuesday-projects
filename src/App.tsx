import { useEffect, useState } from 'react';
import type { Board, User } from '../shared/types';
import { api } from './api';
import BoardView from './components/BoardView';

export default function App() {
  const [me, setMe] = useState<User | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [boards, setBoards] = useState<Board[]>([]);
  const [boardId, setBoardId] = useState<number | null>(() => Number(location.hash.slice(1)) || null);
  const [newName, setNewName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.me(), api.users(), api.boards()])
      .then(([m, u, b]) => { setMe(m); setUsers(u); setBoards(b); if (!boardId && b[0]) setBoardId(b[0].id); })
      .catch((e) => setError(e.message));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (boardId) location.hash = String(boardId); }, [boardId]);
  useEffect(() => { if (!error) return; const t = setTimeout(() => setError(null), 5000); return () => clearTimeout(t); }, [error]);

  async function createBoard() {
    const name = newName?.trim(); setNewName(null);
    if (!name) return;
    try { const b = await api.createBoard(name); setBoards((bs) => [...bs, b].sort((a, c) => a.name.localeCompare(c.name))); setBoardId(b.id); }
    catch (e) { setError((e as Error).message); }
  }

  if (!me) return <div className="splash">{error ?? 'Loading…'}</div>;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">Tuesday Projects</div>
        <div className="side-label">Boards</div>
        <nav>
          {boards.map((b) => (
            <button key={b.id} className={'side-item' + (b.id === boardId ? ' active' : '')} onClick={() => setBoardId(b.id)}>{b.name}</button>
          ))}
        </nav>
        {newName === null
          ? <button className="side-add" onClick={() => setNewName('')}>+ New board</button>
          : <input autoFocus className="side-input" placeholder="Board name" maxLength={200} value={newName}
              onChange={(e) => setNewName(e.target.value)} onBlur={createBoard}
              onKeyDown={(e) => { if (e.key === 'Enter') createBoard(); if (e.key === 'Escape') setNewName(null); }} />}
        <div className="side-user" title={me.email}>{me.name}{me.role === 'admin' && <span className="badge">admin</span>}</div>
      </aside>
      <main className="main">
        {boardId
          ? <BoardView key={boardId} boardId={boardId} me={me} users={users} onError={setError}
              onBoardChanged={(b) => setBoards((bs) => bs.map((x) => (x.id === b.id ? b : x)))}
              onBoardDeleted={(id) => { const rest = boards.filter((x) => x.id !== id); setBoards(rest); setBoardId(rest[0]?.id ?? null); }} />
          : <div className="empty">Create a board to get started.</div>}
      </main>
      {error && <div className="toast" role="alert" onClick={() => setError(null)}>{error}</div>}
    </div>
  );
}
