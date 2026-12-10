import { useEffect, useMemo, useRef, useState } from 'react';
import type { Board, BoardDetail, Group, Priority, Task, User } from '../../shared/types';
import { api } from '../api';
import { todayBrisbane } from '../dates';
import { DateCell, EditableText, OwnerCell, PriorityCell, StatusCell } from './cells';
import TaskPanel from './TaskPanel';
import Kanban from './Kanban';
import Timeline from './Timeline';
import Dashboard from './Dashboard';
import Automations from './Automations';

interface Props {
  boardId: number; me: User; users: User[]; initialTask?: number | null;
  onError: (m: string) => void; onBoardChanged: (b: Board) => void; onBoardDeleted: (id: number) => void;
}

type SortKey = '' | 'name' | 'owner' | 'status' | 'priority' | 'start_date' | 'due_date';
const PRIORITY_RANK: Record<Priority, number> = { High: 0, Medium: 1, Low: 2 };
type View = 'table' | 'kanban' | 'timeline' | 'dashboard' | 'automations';
type Drag = { kind: 'task'; id: number } | { kind: 'group'; id: number } | null;

export default function BoardView({ boardId, me, users, initialTask = null, onError, onBoardChanged, onBoardDeleted }: Props) {
  const [d, setD] = useState<BoardDetail | null>(null);
  const [search, setSearch] = useState('');
  const [owner, setOwner] = useState('');
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [sort, setSort] = useState<SortKey>('');
  const [desc, setDesc] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [openTask, setOpenTask] = useState<number | null>(initialTask);
  const [view, setViewState] = useState<View>(() => (localStorage.getItem('tp.view') as View) || 'table');
  const setView = (v: View) => { localStorage.setItem('tp.view', v); setViewState(v); };
  const [newTask, setNewTask] = useState<Record<number, string>>({});
  const drag = useRef<Drag>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const today = todayBrisbane();

  const load = () => api.board(boardId).then(setD).catch((e) => onError(e.message));
  useEffect(() => { load(); }, [boardId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Run an optimistic change; on failure show the error and reload server state. */
  async function act(fn: () => Promise<unknown>) {
    try { await fn(); } catch (e) { onError((e as Error).message); load(); }
  }
  const setTasks = (f: (ts: Task[]) => Task[]) => setD((x) => (x ? { ...x, tasks: f(x.tasks) } : x));
  const setGroups = (f: (gs: Group[]) => Group[]) => setD((x) => (x ? { ...x, groups: f(x.groups) } : x));

  function patchTask(id: number, changes: Partial<Task>) {
    setTasks((ts) => ts.map((t) => (t.id === id ? { ...t, ...changes } : t)));
    act(async () => { const t = await api.updateTask(id, changes); setTasks((ts) => ts.map((x) => (x.id === id ? t : x))); });
  }

  const statusById = useMemo(() => new Map(d?.statuses.map((s) => [s.id, s]) ?? []), [d?.statuses]);
  const userName = (email: string | null) => users.find((u) => u.email.toLowerCase() === email?.toLowerCase())?.name ?? '';
  const filtering = !!(search || owner || status || priority);
  const canDrag = !filtering && !sort;

  const visible = useMemo(() => {
    if (!d) return new Map<number, Task[]>();
    const q = search.trim().toLowerCase();
    let ts = d.tasks.filter((t) =>
      (!q || t.name.toLowerCase().includes(q) || t.notes.toLowerCase().includes(q)) &&
      (!owner || (owner === '-' ? !t.owner_email : t.owner_email?.toLowerCase() === owner.toLowerCase())) &&
      (!status || String(t.status_id) === status) &&
      (!priority || (priority === '-' ? !t.priority : t.priority === priority)));
    const val = (t: Task): string | number => {
      switch (sort) {
        case 'name': return t.name.toLowerCase();
        case 'owner': return userName(t.owner_email).toLowerCase() || '￿';
        case 'status': return statusById.get(t.status_id ?? -1)?.sort_order ?? 99;
        case 'priority': return t.priority ? PRIORITY_RANK[t.priority] : 99;
        case 'start_date': case 'due_date': return t[sort] ?? '9999';
        default: return t.sort_order;
      }
    };
    ts = [...ts].sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : a.sort_order - b.sort_order) * (sort && desc ? -1 : 1); });
    const m = new Map<number, Task[]>();
    for (const g of d.groups) m.set(g.id, []);
    for (const t of ts) m.get(t.group_id)?.push(t);
    return m;
  }, [d, search, owner, status, priority, sort, desc, statusById]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!d) return <div className="empty">Loading…</div>;
  const flat = [...visible.values()].flat();
  const board = d.board;

  // ---- drag and drop (HTML5, no library) ----
  function dropTask(groupId: number, beforeId: number | null) {
    const cur = drag.current; drag.current = null; setDropTarget(null);
    if (cur?.kind !== 'task' || cur.id === beforeId) return;
    const order = d!.tasks.filter((t) => t.group_id === groupId && t.id !== cur.id).sort((a, b) => a.sort_order - b.sort_order).map((t) => t.id);
    order.splice(beforeId === null ? order.length : Math.max(0, order.indexOf(beforeId)), 0, cur.id);
    setTasks((ts) => ts.map((t) => { const i = order.indexOf(t.id); return i < 0 ? t : { ...t, group_id: groupId, sort_order: i }; }));
    act(() => api.reorderTasks(groupId, order));
  }
  function dropGroup(beforeId: number) {
    const cur = drag.current; drag.current = null; setDropTarget(null);
    if (cur?.kind !== 'group' || cur.id === beforeId) return;
    const order = d!.groups.map((g) => g.id).filter((id) => id !== cur.id);
    order.splice(order.indexOf(beforeId), 0, cur.id);
    setGroups((gs) => order.map((id, i) => ({ ...gs.find((g) => g.id === id)!, sort_order: i })));
    act(() => api.reorderGroups(boardId, order));
  }

  async function addTask(groupId: number) {
    const name = newTask[groupId]?.trim(); if (!name) return;
    setNewTask((n) => ({ ...n, [groupId]: '' }));
    act(async () => { const t = await api.createTask(groupId, name); setTasks((ts) => [...ts, t]); });
  }

  const sortHeader = (key: SortKey, label: string) => (
    <button className={'th-btn' + (sort === key ? ' on' : '')} onClick={() => { if (sort === key) { if (desc) { setSort(''); setDesc(false); } else setDesc(true); } else { setSort(key); setDesc(false); } }}>
      {label}{sort === key ? (desc ? ' ↓' : ' ↑') : ''}
    </button>
  );
  const openT = d.tasks.find((t) => t.id === openTask);

  return (
    <div className={'board' + (openT ? ' with-panel' : '')}>
      <header className="board-head">
        <EditableText className="board-title" value={board.name} onSave={(name) => act(async () => onBoardChanged(await api.updateBoard(boardId, { name })))} />
        <EditableText className="board-desc" value={board.description} maxLength={1000} placeholder="Add a description"
          onSave={(description) => act(async () => onBoardChanged(await api.updateBoard(boardId, { description })))} />
        {me.role === 'admin' && <button className="link danger" onClick={() => confirm(`Delete board "${board.name}" and all its tasks?`) && act(async () => { await api.deleteBoard(boardId); onBoardDeleted(boardId); })}>Delete board</button>}
      </header>
      <div className="tabs" role="tablist">
        {(['table', 'kanban', 'timeline', 'dashboard', 'automations'] as View[]).map((v) => (
          <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>
            {{ table: 'Table', kanban: 'Kanban', timeline: 'Timeline', dashboard: 'Dashboard', automations: 'Automations' }[v]}
          </button>
        ))}
      </div>

      {view === 'dashboard' && <Dashboard key={d.tasks.length + ':' + d.board.updated_at} boards={[board]} users={users} boardId={boardId} onError={onError} />}
      {view === 'automations' && <Automations boardId={boardId} statuses={d.statuses} onError={onError} />}
      {view !== 'dashboard' && view !== 'automations' && <div className="toolbar">
        {view === 'table' && <button className="btn" onClick={() => act(async () => { const g = await api.createGroup(boardId, 'New group'); setGroups((gs) => [g, ...gs.map((x) => ({ ...x, sort_order: x.sort_order + 1 }))]); })}>+ New group</button>}
        <input className="search" type="search" placeholder="Search tasks" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Filter by owner">
          <option value="">All owners</option><option value="-">Unassigned</option>
          {users.map((u) => <option key={u.email} value={u.email}>{u.name}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
          <option value="">All statuses</option>
          {d.statuses.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
        <select value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Filter by priority">
          <option value="">All priorities</option><option>High</option><option>Medium</option><option>Low</option><option value="-">No priority</option>
        </select>
        {(filtering || sort) && <button className="link" onClick={() => { setSearch(''); setOwner(''); setStatus(''); setPriority(''); setSort(''); setDesc(false); }}>Clear</button>}
        {view === 'table' && !canDrag && <span className="muted small">Clear sort and filters to drag rows</span>}
      </div>}

      {view === 'kanban' && <Kanban tasks={flat} groups={d.groups} statuses={d.statuses} users={users} selected={openTask}
        onOpen={setOpenTask} onMove={(id, status_id) => patchTask(id, { status_id })} />}
      {view === 'timeline' && <Timeline tasks={flat} groups={d.groups} statuses={d.statuses} selected={openTask}
        onOpen={setOpenTask} onDates={(id, start_date, due_date) => patchTask(id, { start_date, due_date })} />}

      {view === 'table' && d.groups.map((g) => {
        const rows = visible.get(g.id) ?? [];
        const all = d.tasks.filter((t) => t.group_id === g.id);
        const isCollapsed = collapsed.has(g.id);
        if (filtering && !rows.length) return null;
        return (
          <section key={g.id} className={'group' + (dropTarget === `g${g.id}` ? ' drop-group' : '')} style={{ ['--gc' as string]: g.colour }}
            onDragOver={(e) => { if (drag.current?.kind === 'group') { e.preventDefault(); setDropTarget(`g${g.id}`); } }}
            onDrop={() => drag.current?.kind === 'group' && dropGroup(g.id)}>
            <div className="group-head">
              <span className="handle" draggable={canDrag} title="Drag to reorder group"
                onDragStart={() => { drag.current = { kind: 'group', id: g.id }; }} onDragEnd={() => { drag.current = null; setDropTarget(null); }}>⋮⋮</span>
              <button className="icon-btn" aria-label={isCollapsed ? 'Expand' : 'Collapse'}
                onClick={() => setCollapsed((s) => { const n = new Set(s); if (n.has(g.id)) n.delete(g.id); else n.add(g.id); return n; })}>{isCollapsed ? '▸' : '▾'}</button>
              <EditableText className="group-name" value={g.name} onSave={(name) => { setGroups((gs) => gs.map((x) => (x.id === g.id ? { ...x, name } : x))); act(() => api.updateGroup(g.id, { name })); }} />
              <input type="color" className="swatch" value={g.colour} aria-label="Group colour"
                onChange={(e) => setGroups((gs) => gs.map((x) => (x.id === g.id ? { ...x, colour: e.target.value } : x)))}
                onBlur={(e) => act(() => api.updateGroup(g.id, { colour: e.target.value }))} />
              <span className="muted small">{all.length} {all.length === 1 ? 'task' : 'tasks'}</span>
              <button className="link danger small" onClick={() => confirm(`Delete group "${g.name}" and its ${all.length} tasks?`) && act(async () => { await api.deleteGroup(g.id); setD((x) => x && ({ ...x, groups: x.groups.filter((y) => y.id !== g.id), tasks: x.tasks.filter((t) => t.group_id !== g.id) })); })}>Delete</button>
            </div>
            {!isCollapsed && (
              <table className="grid tasks">
                <thead><tr>
                  <th className="c-handle" /><th className="c-name">{sortHeader('name', 'Task')}</th><th>{sortHeader('owner', 'Owner')}</th>
                  <th>{sortHeader('status', 'Status')}</th><th>{sortHeader('priority', 'Priority')}</th>
                  <th>{sortHeader('start_date', 'Start')}</th><th>{sortHeader('due_date', 'Due')}</th><th className="c-act" />
                </tr></thead>
                <tbody>
                  {rows.map((t) => {
                    const done = !!statusById.get(t.status_id ?? -1)?.is_done;
                    return (
                      <tr key={t.id} className={(dropTarget === `t${t.id}` ? 'drop-before ' : '') + (openTask === t.id ? 'selected' : '')}
                        onDragOver={(e) => { if (drag.current?.kind === 'task') { e.preventDefault(); setDropTarget(`t${t.id}`); } }}
                        onDrop={(e) => { if (drag.current?.kind === 'task') { e.stopPropagation(); dropTask(g.id, t.id); } }}>
                        <td className="c-handle"><span className="handle" draggable={canDrag} title="Drag to move"
                          onDragStart={() => { drag.current = { kind: 'task', id: t.id }; }} onDragEnd={() => { drag.current = null; setDropTarget(null); }}>⋮⋮</span></td>
                        <td className="c-name">
                          <EditableText value={t.name} onSave={(name) => patchTask(t.id, { name })} />
                          <button className="open-btn" onClick={() => setOpenTask(t.id)} title="Open notes and updates">Open</button>
                        </td>
                        <td className="c-owner"><OwnerCell users={users} value={t.owner_email} onChange={(owner_email) => patchTask(t.id, { owner_email })} /></td>
                        <td className="c-pill c-status"><StatusCell statuses={d.statuses} value={t.status_id} onChange={(status_id) => patchTask(t.id, { status_id })} /></td>
                        <td className="c-pill c-prio"><PriorityCell value={t.priority} onChange={(p) => patchTask(t.id, { priority: p })} /></td>
                        <td className="c-start" data-label="Start"><DateCell value={t.start_date} max={t.due_date} onChange={(start_date) => patchTask(t.id, { start_date })} /></td>
                        <td className="c-due" data-label="Due"><DateCell value={t.due_date} min={t.start_date} overdue={!done && !!t.due_date && t.due_date < today} onChange={(due_date) => patchTask(t.id, { due_date })} /></td>
                        <td className="c-act"><button className="icon-btn" aria-label="Delete task" title="Delete task"
                          onClick={() => confirm(`Delete "${t.name}"?`) && (setTasks((ts) => ts.filter((x) => x.id !== t.id)), openTask === t.id && setOpenTask(null), act(() => api.deleteTask(t.id)))}>🗑</button></td>
                      </tr>
                    );
                  })}
                  <tr className={'add-row' + (dropTarget === `end${g.id}` ? ' drop-before' : '')}
                    onDragOver={(e) => { if (drag.current?.kind === 'task') { e.preventDefault(); setDropTarget(`end${g.id}`); } }}
                    onDrop={(e) => { if (drag.current?.kind === 'task') { e.stopPropagation(); dropTask(g.id, null); } }}>
                    <td className="c-handle" />
                    <td colSpan={7}><input placeholder="+ Add task" maxLength={200} value={newTask[g.id] ?? ''}
                      onChange={(e) => setNewTask((n) => ({ ...n, [g.id]: e.target.value }))}
                      onKeyDown={(e) => e.key === 'Enter' && addTask(g.id)} onBlur={() => addTask(g.id)} /></td>
                  </tr>
                </tbody>
              </table>
            )}
            <StatusBar tasks={all} statuses={d.statuses} />
          </section>
        );
      })}
      {view === 'table' && filtering && !flat.length && <div className="empty">No tasks match.</div>}

      {openT && <TaskPanel task={openT} statuses={d.statuses} users={users} onError={onError}
        onPatch={(c) => patchTask(openT.id, c)} onClose={() => setOpenTask(null)} />}
    </div>
  );
}

function StatusBar({ tasks, statuses }: { tasks: Task[]; statuses: BoardDetail['statuses'] }) {
  if (!tasks.length) return null;
  return (
    <div className="status-bar" aria-label="Status summary">
      {statuses.map((s) => {
        const n = tasks.filter((t) => t.status_id === s.id).length;
        return n ? <span key={s.id} style={{ flex: n, background: s.colour }} title={`${s.label}: ${n}`} /> : null;
      })}
    </div>
  );
}
