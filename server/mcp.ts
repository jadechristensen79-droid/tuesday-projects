// MCP (Model Context Protocol) endpoint so Claude can work with Tuesday as a connector.
// Streamable HTTP transport, stateless, JSON responses. No SDK dependency.
// Every tool calls the existing /api routes in-process, so sign-in (Access JWT), validation,
// permissions (e.g. admin-only board delete) and the audit log all behave exactly as in the app.
import { handleApi, type Env } from './api';
import type { BoardDetail, Board, Status, Task, User, Update, Group } from '../shared/types';

const SUPPORTED = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'tuesday-projects', title: 'Tuesday Projects', version: '0.1.0' };
const INSTRUCTIONS =
  'Tuesday Projects is a task board for a QRA team of five. Dates are YYYY-MM-DD (Australia/Brisbane). ' +
  'Statuses are set by label (e.g. "Not started", "Working on it", "Stuck", "Done"). ' +
  'Call list_boards or get_board first to find board, group and task ids. ' +
  'Confirm with the user before any delete: deletes cannot be undone.';

class ToolError extends Error {}

type Args = Record<string, unknown>;
type Api = <T = unknown>(method: string, path: string, body?: unknown) => Promise<T>;

// ---- input helpers ----
const num = (a: Args, k: string, required = true): number | undefined => {
  const v = a[k];
  if (v === undefined || v === null || v === '') { if (required) throw new ToolError(`${k} is required`); return undefined; }
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new ToolError(`${k} must be a positive whole number`);
  return n;
};
const text = (a: Args, k: string, required = true): string | undefined => {
  const v = a[k];
  if (v === undefined || v === null) { if (required) throw new ToolError(`${k} is required`); return undefined; }
  if (typeof v !== 'string') throw new ToolError(`${k} must be text`);
  return v;
};
/** Accepts YYYY-MM-DD or DD/MM/YYYY; empty string or null clears the date. */
const isoDate = (v: unknown, k: string): string | null | undefined => {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (typeof v !== 'string') throw new ToolError(`${k} must be a date`);
  const au = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const s = au ? `${au[3]}-${au[2].padStart(2, '0')}-${au[1].padStart(2, '0')}` : v;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new ToolError(`${k} must be YYYY-MM-DD or DD/MM/YYYY`);
  return s;
};

async function statusId(api: Api, boardId: number, label: unknown): Promise<number | null | undefined> {
  if (label === undefined) return undefined;
  if (label === null || label === '') return null;
  const d = await api<BoardDetail>('GET', `/api/boards/${boardId}`);
  const s = d.statuses.find((x) => x.label.toLowerCase() === String(label).trim().toLowerCase());
  if (!s) throw new ToolError(`Unknown status "${label}". This board's statuses: ${d.statuses.map((x) => x.label).join(', ')}`);
  return s.id;
}

/** Builds the PATCH body for task fields shared by create_task and update_task. */
async function taskPatch(api: Api, boardId: number, a: Args) {
  const b: Record<string, unknown> = {};
  if (a.name !== undefined) b.name = text(a, 'name');
  if (a.notes !== undefined) b.notes = text(a, 'notes');
  if (a.priority !== undefined) b.priority = a.priority === '' ? null : a.priority;
  const sd = isoDate(a.start_date, 'start_date'); if (sd !== undefined) b.start_date = sd;
  const dd = isoDate(a.due_date, 'due_date'); if (dd !== undefined) b.due_date = dd;
  if (a.owner_email !== undefined) b.owner_email = a.owner_email === '' ? null : a.owner_email;
  const st = await statusId(api, boardId, a.status); if (st !== undefined) b.status_id = st;
  if (a.group_id !== undefined) b.group_id = num(a, 'group_id');
  return b;
}

/** Adds readable status/group/board names to raw tasks. */
function describeTasks(tasks: Task[], statuses: Status[], groups: Group[], boards: Pick<Board, 'id' | 'name'>[]) {
  const st = new Map(statuses.map((s) => [s.id, s])); const gr = new Map(groups.map((g) => [g.id, g.name]));
  const bd = new Map(boards.map((b) => [b.id, b.name]));
  return tasks.map((t) => ({
    id: t.id, name: t.name, board_id: t.board_id, board: bd.get(t.board_id), group_id: t.group_id, group: gr.get(t.group_id),
    status: t.status_id !== null ? st.get(t.status_id)?.label ?? null : null,
    done: t.status_id !== null ? !!st.get(t.status_id)?.is_done : false,
    owner_email: t.owner_email, priority: t.priority, start_date: t.start_date, due_date: t.due_date,
    notes: t.notes || undefined, completed_at: t.completed_at,
  }));
}

// ---- tool definitions ----
const S = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const id = (d: string) => ({ type: 'integer', description: d });
const str = (d: string) => ({ type: 'string', description: d });
const DATE = (d: string) => ({ type: 'string', description: `${d} (YYYY-MM-DD or DD/MM/YYYY; empty string clears)` });
const TASK_FIELDS = {
  notes: str('Notes, up to 1,000 characters'),
  status: str('Status label, e.g. "Not started", "Working on it", "Stuck", "Done"'),
  priority: { type: 'string', enum: ['High', 'Medium', 'Low', ''], description: 'Priority; empty string clears' },
  owner_email: str('Owner email (must be a listed user); empty string clears'),
  start_date: DATE('Start date'), due_date: DATE('Due date'),
};
const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const DESTROY = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

interface Tool { name: string; title: string; description: string; inputSchema: unknown; annotations: unknown; run: (api: Api, a: Args) => Promise<unknown> }

const tools: Tool[] = [
  { name: 'whoami', title: 'Who am I', description: 'The signed-in user (email, name, role).', inputSchema: S({}), annotations: READ,
    run: (api) => api('GET', '/api/me') },
  { name: 'list_users', title: 'List users', description: 'Users who can own tasks.', inputSchema: S({}), annotations: READ,
    run: (api) => api('GET', '/api/users') },
  { name: 'list_boards', title: 'List boards', description: 'All boards with ids.', inputSchema: S({}), annotations: READ,
    run: (api) => api('GET', '/api/boards') },
  { name: 'get_board', title: 'Get board', description: 'One board with its groups, statuses and all tasks.',
    inputSchema: S({ board_id: id('Board id') }, ['board_id']), annotations: READ,
    run: async (api, a) => {
      const d = await api<BoardDetail>('GET', `/api/boards/${num(a, 'board_id')}`);
      return { board: d.board, groups: d.groups.map((g) => ({ id: g.id, name: g.name })),
        statuses: d.statuses.map((s) => ({ id: s.id, label: s.label, done: !!s.is_done })),
        tasks: describeTasks(d.tasks, d.statuses, d.groups, [d.board]) };
    } },
  { name: 'search_tasks', title: 'Search tasks',
    description: 'Find tasks across all boards (or one board) by text, owner, status, overdue or due-date range. Done tasks are excluded unless include_done is true.',
    inputSchema: S({
      query: str('Text to match in task name or notes'), board_id: id('Limit to one board'),
      owner_email: str('Owner email; "-" for unassigned'), status: str('Status label'),
      overdue: { type: 'boolean', description: 'Only open tasks due before today' },
      due_from: DATE('Due on or after'), due_to: DATE('Due on or before'),
      include_done: { type: 'boolean', description: 'Include completed tasks (default false)' },
      limit: { type: 'integer', description: 'Max results (default 50, max 200)' },
    }), annotations: READ,
    run: async (api, a) => {
      const boards = await api<Board[]>('GET', '/api/boards');
      const bid = num(a, 'board_id', false);
      const details: BoardDetail[] = [];
      for (const b of boards) if (!bid || b.id === bid) details.push(await api<BoardDetail>('GET', `/api/boards/${b.id}`));
      let rows = describeTasks(details.flatMap((d) => d.tasks), details.flatMap((d) => d.statuses), details.flatMap((d) => d.groups), boards);
      const today = new Date(Date.now() + 10 * 3600_000).toISOString().slice(0, 10);
      const q = (text(a, 'query', false) ?? '').toLowerCase().trim();
      const owner = text(a, 'owner_email', false); const status = text(a, 'status', false);
      const from = isoDate(a.due_from, 'due_from'); const to = isoDate(a.due_to, 'due_to');
      if (!a.include_done) rows = rows.filter((t) => !t.done);
      if (q) rows = rows.filter((t) => t.name.toLowerCase().includes(q) || (t.notes ?? '').toLowerCase().includes(q));
      if (owner === '-') rows = rows.filter((t) => !t.owner_email);
      else if (owner) rows = rows.filter((t) => t.owner_email?.toLowerCase() === owner.toLowerCase());
      if (status) rows = rows.filter((t) => (t.status ?? '').toLowerCase() === status.toLowerCase());
      if (a.overdue) rows = rows.filter((t) => !t.done && !!t.due_date && t.due_date < today);
      if (from) rows = rows.filter((t) => !!t.due_date && t.due_date >= from);
      if (to) rows = rows.filter((t) => !!t.due_date && t.due_date <= to);
      rows.sort((x, y) => (x.due_date ?? '9999').localeCompare(y.due_date ?? '9999') || x.id - y.id);
      const limit = Math.min(Math.max(Number(a.limit) || 50, 1), 200);
      return { today, count: rows.length, tasks: rows.slice(0, limit) };
    } },
  { name: 'my_work', title: 'My work', description: "Tasks owned by the signed-in user across all boards.", inputSchema: S({}), annotations: READ,
    run: async (api) => {
      const d = await api<{ tasks: Task[]; statuses: Status[]; boards: Pick<Board, 'id' | 'name'>[] }>('GET', '/api/my-work');
      return describeTasks(d.tasks, d.statuses, [], d.boards);
    } },
  { name: 'get_dashboard', title: 'Get dashboard',
    description: 'Dashboard figures: totals, overdue, due this week, by status, by owner, completed per week.',
    inputSchema: S({ board_id: id('Limit to one board'), owner_email: str('Limit to one owner; "-" for unassigned') }), annotations: READ,
    run: (api, a) => {
      const q = new URLSearchParams();
      const b = num(a, 'board_id', false); if (b) q.set('board', String(b));
      const o = text(a, 'owner_email', false); if (o) q.set('owner', o);
      return api('GET', '/api/dashboard?' + q);
    } },
  { name: 'list_task_updates', title: 'List task updates', description: 'Comment thread on a task, newest first.',
    inputSchema: S({ task_id: id('Task id') }, ['task_id']), annotations: READ,
    run: (api, a) => api<Update[]>('GET', `/api/tasks/${num(a, 'task_id')}/updates`) },

  { name: 'create_task', title: 'Create task',
    description: 'Add a task. Give group_id, or board_id to use the first group on that board. Other fields are optional.',
    inputSchema: S({ name: str('Task name, up to 200 characters'), board_id: id('Board id (uses its first group)'), group_id: id('Group id'), ...TASK_FIELDS }, ['name']),
    annotations: WRITE,
    run: async (api, a) => {
      let gid = num(a, 'group_id', false);
      if (!gid) {
        const d = await api<BoardDetail>('GET', `/api/boards/${num(a, 'board_id')}`);
        if (!d.groups.length) throw new ToolError('That board has no groups; create one first');
        gid = d.groups[0].id;
      }
      const t = await api<Task>('POST', `/api/groups/${gid}/tasks`, { name: text(a, 'name') });
      const patch = await taskPatch(api, t.board_id, { ...a, name: undefined, group_id: undefined });
      return Object.keys(patch).length ? api<Task>('PATCH', `/api/tasks/${t.id}`, patch) : t;
    } },
  { name: 'update_task', title: 'Update task', description: 'Change any task fields. Only the fields given are changed. group_id moves the task within its board.',
    inputSchema: S({ task_id: id('Task id'), name: str('New name'), group_id: id('Move to this group (same board)'), ...TASK_FIELDS }, ['task_id']),
    annotations: { ...WRITE, idempotentHint: true },
    run: async (api, a) => {
      const tid = num(a, 'task_id')!;
      const boardId = await findTaskBoard(api, tid);
      return api<Task>('PATCH', `/api/tasks/${tid}`, await taskPatch(api, boardId, a));
    } },
  { name: 'add_task_update', title: 'Add task update', description: 'Post a comment to a task thread (up to 1,000 characters).',
    inputSchema: S({ task_id: id('Task id'), text: str('Comment text') }, ['task_id', 'text']), annotations: WRITE,
    run: (api, a) => api('POST', `/api/tasks/${num(a, 'task_id')}/updates`, { text: text(a, 'text') }) },
  { name: 'delete_task', title: 'Delete task', description: 'Permanently delete a task and its comments. Cannot be undone; confirm with the user first.',
    inputSchema: S({ task_id: id('Task id') }, ['task_id']), annotations: DESTROY,
    run: (api, a) => api('DELETE', `/api/tasks/${num(a, 'task_id')}`) },

  { name: 'create_board', title: 'Create board', description: 'New board with default statuses and one group.',
    inputSchema: S({ name: str('Board name'), description: str('Description') }, ['name']), annotations: WRITE,
    run: (api, a) => api('POST', '/api/boards', { name: text(a, 'name'), ...(a.description !== undefined ? { description: text(a, 'description') } : {}) }) },
  { name: 'update_board', title: 'Update board', description: 'Rename a board or change its description.',
    inputSchema: S({ board_id: id('Board id'), name: str('New name'), description: str('New description') }, ['board_id']),
    annotations: { ...WRITE, idempotentHint: true },
    run: (api, a) => api('PATCH', `/api/boards/${num(a, 'board_id')}`, { name: a.name, description: a.description }) },
  { name: 'delete_board', title: 'Delete board', description: 'Permanently delete a board with all its groups, tasks and comments (admins only). Cannot be undone; confirm with the user first.',
    inputSchema: S({ board_id: id('Board id') }, ['board_id']), annotations: DESTROY,
    run: (api, a) => api('DELETE', `/api/boards/${num(a, 'board_id')}`) },
  { name: 'create_group', title: 'Create group', description: 'Add a group to a board (it appears at the top).',
    inputSchema: S({ board_id: id('Board id'), name: str('Group name'), colour: str('Colour #rrggbb (optional)') }, ['board_id', 'name']), annotations: WRITE,
    run: (api, a) => api('POST', `/api/boards/${num(a, 'board_id')}/groups`, { name: text(a, 'name'), colour: a.colour }) },
  { name: 'update_group', title: 'Update group', description: 'Rename a group or change its colour.',
    inputSchema: S({ group_id: id('Group id'), name: str('New name'), colour: str('Colour #rrggbb') }, ['group_id']),
    annotations: { ...WRITE, idempotentHint: true },
    run: (api, a) => api('PATCH', `/api/groups/${num(a, 'group_id')}`, { name: a.name, colour: a.colour }) },
  { name: 'delete_group', title: 'Delete group', description: 'Permanently delete a group and every task in it. Cannot be undone; confirm with the user first.',
    inputSchema: S({ group_id: id('Group id') }, ['group_id']), annotations: DESTROY,
    run: (api, a) => api('DELETE', `/api/groups/${num(a, 'group_id')}`) },
];

async function findTaskBoard(api: Api, taskId: number): Promise<number> {
  for (const b of await api<Board[]>('GET', '/api/boards')) {
    const d = await api<BoardDetail>('GET', `/api/boards/${b.id}`);
    if (d.tasks.some((t) => t.id === taskId)) return b.id;
  }
  throw new ToolError(`Task ${taskId} not found`);
}

// ---- JSON-RPC plumbing ----
interface Rpc { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: Record<string, unknown> }
const rpcResult = (id: Rpc['id'], result: unknown) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id: Rpc['id'] | null, code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const reply = (data: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...extra } });

/** In-process call to the existing API, carrying the caller's Access credentials. */
function apiFor(req: Request, env: Env): Api {
  const origin = new URL(req.url).origin;
  const pass = ['cf-access-jwt-assertion', 'cookie', 'cf-access-authenticated-user-email'];
  return async <T>(method: string, path: string, b?: unknown) => {
    const headers = new Headers({ 'content-type': 'application/json' });
    for (const h of pass) { const v = req.headers.get(h); if (v) headers.set(h, v); }
    const res = await handleApi(new Request(origin + path, { method, headers, body: b === undefined ? undefined : JSON.stringify(b) }), env);
    const data = await res.json().catch(() => ({})) as { error?: string };
    if (!res.ok) throw new ToolError(data.error ?? `Request failed (${res.status})`);
    return data as T;
  };
}

async function dispatch(msg: Rpc, api: Api): Promise<unknown | null> {
  const isNotification = msg.id === undefined;
  switch (msg.method) {
    case 'initialize': {
      const asked = String(msg.params?.protocolVersion ?? '');
      return rpcResult(msg.id, {
        protocolVersion: SUPPORTED.includes(asked) ? asked : SUPPORTED[0],
        capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS,
      });
    }
    case 'ping': return rpcResult(msg.id, {});
    case 'tools/list':
      return rpcResult(msg.id, { tools: tools.map(({ run: _r, ...t }) => t) });
    case 'tools/call': {
      const name = String(msg.params?.name ?? '');
      const tool = tools.find((t) => t.name === name);
      if (!tool) return rpcError(msg.id, -32602, `Unknown tool: ${name}`);
      const args = (msg.params?.arguments ?? {}) as Args;
      try {
        const out = await tool.run(api, args);
        return rpcResult(msg.id, { content: [{ type: 'text', text: JSON.stringify(out, null, 1) }] });
      } catch (e) {
        if (e instanceof ToolError) return rpcResult(msg.id, { content: [{ type: 'text', text: e.message }], isError: true });
        throw e;
      }
    }
    default:
      if (isNotification) return null;   // notifications/initialized etc.
      return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

export async function handleMcp(req: Request, env: Env): Promise<Response> {
  if (req.method === 'GET' || req.method === 'DELETE') return new Response(null, { status: 405, headers: { allow: 'POST' } });
  if (req.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });

  // Sign-in check up front: same rules as the app (Access JWT, listed users only).
  const api = apiFor(req, env);
  const me = await handleApi(new Request(new URL('/api/me', req.url), { headers: req.headers }), env);
  if (!me.ok) return reply(rpcError(null, -32001, ((await me.json().catch(() => ({}))) as { error?: string }).error ?? 'Not signed in'), me.status);

  let payload: unknown;
  try { payload = await req.json(); } catch { return reply(rpcError(null, -32700, 'Parse error'), 400); }
  const batch = Array.isArray(payload);
  const msgs = (batch ? payload : [payload]) as Rpc[];
  if (!msgs.length || msgs.some((m) => !m || m.jsonrpc !== '2.0' || typeof m.method !== 'string'))
    return reply(rpcError(null, -32600, 'Invalid request'), 400);
  try {
    const out: unknown[] = [];
    for (const m of msgs) { const r = await dispatch(m, api); if (r !== null) out.push(r); }
    if (!out.length) return new Response(null, { status: 202 });
    return reply(batch ? out : out[0]);
  } catch (e) {
    console.error(e);
    return reply(rpcError(null, -32603, 'Server error'), 500);
  }
}
