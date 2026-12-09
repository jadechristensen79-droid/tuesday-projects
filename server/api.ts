import { LIMITS, type Automation, type NotificationLog, type Dashboard, type Board, type Group, type Status, type Task, type Update, type User } from '../shared/types';

import { addDays, brisbaneToday, deliver, layout, runDaily, APP_NAME, type Mailer } from './notify';
import { parseRule, runEventAutomations } from './automations';
import { verifyAccessJwt, type KeySource } from './auth';

export interface Env {
  DB: D1Database;
  DEV_USER_EMAIL?: string;
  EMAIL_MODE?: string;   // 'live' sends; anything else (default) only logs ("stubbed")
  EMAIL_FROM?: string;   // e.g. tasks@your-domain
  APP_URL?: string;      // used for links in emails
  mailer?: Mailer;       // injected by the runtime entry point
  ACCESS_TEAM_DOMAIN?: string;    // e.g. yourteam.cloudflareaccess.com
  ACCESS_AUD?: string;            // the Access application's Audience (AUD) tag
  BOOTSTRAP_ADMIN_EMAIL?: string; // first admin, created on first sign-in while the user list is empty
  accessKeys?: KeySource;         // tests only
}

class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const DEFAULT_STATUSES: [string, string, number][] = [
  ['Not started', '#c4c4c4', 0], ['Working on it', '#fdab3d', 0], ['Stuck', '#e2445c', 0], ['Done', '#00c875', 1],
];
const GROUP_COLOURS = ['#4f7cff', '#a25ddc', '#00a9a5', '#ff7a45', '#7e8a97', '#e2445c'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// ---- validation helpers ----
function str(v: unknown, field: string, max: number, required = true): string {
  if (typeof v !== 'string') throw new HttpError(400, `${field} must be text`);
  const s = v.trim();
  if (required && !s) throw new HttpError(400, `${field} is required`);
  if (s.length > max) throw new HttpError(400, `${field} must be ${max} characters or fewer`);
  return s;
}
function date(v: unknown, field: string): string | null {
  if (v === null || v === '') return null;
  if (typeof v !== 'string' || !DATE_RE.test(v) || isNaN(Date.parse(v))) throw new HttpError(400, `${field} must be a date`);
  return v;
}
function ids(v: unknown): number[] {
  if (!Array.isArray(v) || !v.every((n) => Number.isInteger(n))) throw new HttpError(400, 'ids must be a list of numbers');
  return v as number[];
}
async function body(req: Request): Promise<Record<string, unknown>> {
  try { const b = await req.json(); if (b && typeof b === 'object') return b as Record<string, unknown>; } catch { /* fallthrough */ }
  throw new HttpError(400, 'Invalid JSON body');
}

// ---- auth: Cloudflare Access verified email, or DEV_USER_EMAIL in local dev ----
// Production: verify the Access JWT (fail closed if Access isn't configured). Local dev: DEV_USER_EMAIL.
async function currentUser(req: Request, env: Env): Promise<User> {
  let email: string | null;
  if (env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD) {
    const cookie = req.headers.get('cookie')?.match(/(?:^|;\s*)CF_Authorization=([^;]+)/)?.[1] ?? null;
    email = await verifyAccessJwt(req.headers.get('cf-access-jwt-assertion') ?? cookie, env.ACCESS_TEAM_DOMAIN, env.ACCESS_AUD, env.accessKeys);
  } else if (env.DEV_USER_EMAIL) {
    email = req.headers.get('cf-access-authenticated-user-email') ?? env.DEV_USER_EMAIL;
  } else {
    throw new HttpError(503, 'Sign-in is not configured: set ACCESS_TEAM_DOMAIN and ACCESS_AUD');
  }
  if (!email) throw new HttpError(401, 'Not signed in');
  const find = () => env.DB.prepare('SELECT email, name, role, reminders_enabled FROM users WHERE email = ?').bind(email).first<User>();
  let user = await find();
  if (!user && env.BOOTSTRAP_ADMIN_EMAIL && email.toLowerCase() === env.BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
      && !(await env.DB.prepare('SELECT 1 FROM users LIMIT 1').first())) {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO users (email, name, role) VALUES (?, ?, 'admin')").bind(email.toLowerCase(), email.split('@')[0]),
      audit(env, email, 'bootstrap', 'user', null, { email }),
    ]);
    user = await find();
  }
  if (!user) throw new HttpError(403, 'Your email is not on the user list');
  return user;
}

const audit = (env: Env, actor: string, action: string, entity: string, id: number | null, detail?: unknown) =>
  env.DB.prepare('INSERT INTO audit_log (actor_email, action, entity, entity_id, detail) VALUES (?,?,?,?,?)')
    .bind(actor, action, entity, id, detail === undefined ? null : JSON.stringify(detail));

async function must<T>(p: Promise<T | null>, what: string): Promise<T> {
  const r = await p; if (!r) throw new HttpError(404, `${what} not found`); return r;
}

// ---- routes ----
type Handler = (ctx: { req: Request; env: Env; user: User; p: string[] }) => Promise<Response>;
const routes: [string, RegExp, Handler][] = [];
const route = (method: string, path: string, h: Handler) =>
  routes.push([method, new RegExp('^' + path.replace(/:\w+/g, '(\\d+)') + '$'), h]);

route('GET', '/api/me', async ({ user }) => json(user));
route('GET', '/api/users', async ({ env }) =>
  json((await env.DB.prepare('SELECT email, name, role, reminders_enabled FROM users ORDER BY name').all<User>()).results));

route('PATCH', '/api/me', async ({ req, env, user }) => {
  const b = await body(req);
  if (typeof b.reminders_enabled !== 'boolean') throw new HttpError(400, 'reminders_enabled must be true or false');
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET reminders_enabled = ? WHERE email = ?').bind(b.reminders_enabled ? 1 : 0, user.email),
    audit(env, user.email, 'update', 'preferences', null, b),
  ]);
  return json(await env.DB.prepare('SELECT email, name, role, reminders_enabled FROM users WHERE email = ?').bind(user.email).first<User>());
});

// ---- admin: user list ----
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function requireAdmin(user: User) { if (user.role !== 'admin') throw new HttpError(403, 'Admins only'); }
function role(v: unknown): 'admin' | 'member' {
  if (v !== 'admin' && v !== 'member') throw new HttpError(400, 'Role must be admin or member');
  return v;
}
async function adminCount(env: Env) {
  return (await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").first<{ n: number }>())!.n;
}

route('POST', '/api/users', async ({ req, env, user }) => {
  requireAdmin(user); const b = await body(req);
  const email = str(b.email, 'Email', 254).toLowerCase();
  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Email is not valid');
  const name = str(b.name, 'Name', 100);
  const r = b.role === undefined ? 'member' : role(b.role);
  if (await env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first()) throw new HttpError(409, 'That email is already listed');
  await env.DB.batch([
    env.DB.prepare('INSERT INTO users (email, name, role) VALUES (?,?,?)').bind(email, name, r),
    audit(env, user.email, 'create', 'user', null, { email, name, role: r }),
  ]);
  return json(await env.DB.prepare('SELECT email, name, role, reminders_enabled FROM users WHERE email = ?').bind(email).first<User>(), 201);
});

route('PATCH', '/api/users', async ({ req, env, user }) => {
  requireAdmin(user); const b = await body(req);
  const email = str(b.email, 'Email', 254);
  const target = await must(env.DB.prepare('SELECT email, name, role FROM users WHERE email = ?').bind(email).first<User>(), 'User');
  const sets: string[] = []; const vals: unknown[] = [];
  if (b.name !== undefined) { sets.push('name = ?'); vals.push(str(b.name, 'Name', 100)); }
  if (b.role !== undefined) {
    const r = role(b.role);
    if (r === 'member' && target.role === 'admin') {
      if (target.email.toLowerCase() === user.email.toLowerCase()) throw new HttpError(400, 'You cannot remove your own admin role');
      if ((await adminCount(env)) <= 1) throw new HttpError(400, 'There must be at least one admin');
    }
    sets.push('role = ?'); vals.push(r);
  }
  if (b.reminders_enabled !== undefined) {
    if (typeof b.reminders_enabled !== 'boolean') throw new HttpError(400, 'reminders_enabled must be true or false');
    sets.push('reminders_enabled = ?'); vals.push(b.reminders_enabled ? 1 : 0);
  }
  if (!sets.length) throw new HttpError(400, 'Nothing to update');
  await env.DB.batch([
    env.DB.prepare(`UPDATE users SET ${sets.join(', ')} WHERE email = ?`).bind(...vals, target.email),
    audit(env, user.email, 'update', 'user', null, b),
  ]);
  return json(await env.DB.prepare('SELECT email, name, role, reminders_enabled FROM users WHERE email = ?').bind(target.email).first<User>());
});

route('DELETE', '/api/users', async ({ req, env, user }) => {
  requireAdmin(user);
  const email = str((await body(req)).email, 'Email', 254);
  const target = await must(env.DB.prepare('SELECT email, role FROM users WHERE email = ?').bind(email).first<User>(), 'User');
  if (target.email.toLowerCase() === user.email.toLowerCase()) throw new HttpError(400, 'You cannot remove yourself');
  // Their tasks become unassigned; their comments and audit history stay.
  await env.DB.batch([
    env.DB.prepare('UPDATE tasks SET owner_email = NULL WHERE owner_email = ?').bind(target.email),
    env.DB.prepare('UPDATE boards SET owner_email = ? WHERE owner_email = ?').bind(user.email, target.email),
    env.DB.prepare('DELETE FROM users WHERE email = ?').bind(target.email),
    audit(env, user.email, 'delete', 'user', null, { email: target.email }),
  ]);
  return json({ ok: true });
});

// All tasks owned by the signed-in user, across boards.
route('GET', '/api/my-work', async ({ env, user }) => {
  const [tasks, statuses, boards] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM tasks WHERE lower(owner_email) = lower(?) ORDER BY due_date IS NULL, due_date, id').bind(user.email),
    env.DB.prepare('SELECT * FROM statuses WHERE board_id IN (SELECT board_id FROM tasks WHERE lower(owner_email) = lower(?)) ORDER BY board_id, sort_order').bind(user.email),
    env.DB.prepare('SELECT id, name FROM boards ORDER BY name'),
  ]);
  return json({ tasks: tasks.results, statuses: statuses.results, boards: boards.results });
});

// ---- dashboards ----
const mondayOf = (iso: string) => addDays(iso, -((new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7));
// SQLite UTC datetime -> Brisbane calendar date (UTC+10, no daylight saving).
const brisbaneDate = (utc: string) => new Date(Date.parse(utc.replace(' ', 'T') + 'Z') + 10 * 3600_000).toISOString().slice(0, 10);

route('GET', '/api/dashboard', async ({ req, env }) => {
  const q = new URL(req.url).searchParams;
  const boardId = q.get('board') ? Number(q.get('board')) : null;
  const owner = q.get('owner') ?? '';
  const where: string[] = []; const args: unknown[] = [];
  if (boardId) { where.push('board_id = ?'); args.push(boardId); }
  if (owner === '-') where.push('owner_email IS NULL');
  else if (owner) { where.push('lower(owner_email) = lower(?)'); args.push(owner); }
  const sqlWhere = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const [tr, sr, ur] = await env.DB.batch([
    env.DB.prepare(`SELECT * FROM tasks ${sqlWhere}`).bind(...args),
    env.DB.prepare(`SELECT * FROM statuses ${boardId ? 'WHERE board_id = ?' : ''} ORDER BY sort_order, id`).bind(...(boardId ? [boardId] : [])),
    env.DB.prepare('SELECT email, name, role FROM users ORDER BY name'),
  ]);
  const tasks = tr.results as unknown as Task[]; const statuses = sr.results as unknown as Status[]; const users = ur.results as unknown as User[];

  const today = brisbaneToday(); const weekStart = mondayOf(today); const weekEnd = addDays(weekStart, 6);
  const status = new Map(statuses.map((s) => [s.id, s]));
  const fallback = new Map<number, Status>(); // tasks with no status count as their board's first status
  for (const s of statuses) if (!fallback.has(s.board_id)) fallback.set(s.board_id, s);
  const st = (t: Task) => (t.status_id !== null && status.get(t.status_id)) || fallback.get(t.board_id)!;
  const isDone = (t: Task) => !!st(t)?.is_done;
  const isOverdue = (t: Task) => !isDone(t) && !!t.due_date && t.due_date < today;

  // Statuses merge across boards by label, in board order.
  const labels: { label: string; colour: string; done: boolean }[] = [];
  for (const s of statuses) if (!labels.some((l) => l.label === s.label)) labels.push({ label: s.label, colour: s.colour, done: !!s.is_done });
  const byStatus = labels.map((l) => ({ ...l, count: tasks.filter((t) => st(t)?.label === l.label).length }));

  const owners: { email: string | null; name: string }[] = [...users.map((u) => ({ email: u.email, name: u.name })), { email: null, name: 'Unassigned' }];
  const byOwner = owners.map((o) => {
    const mine = tasks.filter((t) => (o.email ? t.owner_email?.toLowerCase() === o.email.toLowerCase() : !t.owner_email) && !isDone(t));
    const counts: Record<string, number> = {};
    for (const t of mine) counts[st(t).label] = (counts[st(t).label] ?? 0) + 1;
    return { ...o, open: mine.length, overdue: mine.filter(isOverdue).length, byStatus: counts };
  }).filter((o) => o.open > 0 || (o.email !== null && !owner));

  const completed = tasks.filter((t) => isDone(t) && t.completed_at).map((t) => brisbaneDate(t.completed_at!));
  const completedPerWeek = Array.from({ length: 8 }, (_, i) => {
    const ws = addDays(weekStart, (i - 7) * 7); const we = addDays(ws, 6);
    return { weekStart: ws, count: completed.filter((d) => d >= ws && d <= we).length };
  });

  const open = tasks.filter((t) => !isDone(t));
  const data: Dashboard = {
    today, weekStart, weekEnd,
    totals: {
      total: tasks.length, open: open.length, overdue: open.filter(isOverdue).length,
      dueThisWeek: open.filter((t) => !!t.due_date && t.due_date >= today && t.due_date <= weekEnd).length,
      completedThisWeek: completedPerWeek[7].count,
    },
    byStatus, byOwner, completedPerWeek,
  };
  return json(data);
});

// ---- automations ----
route('GET', '/api/boards/:id/automations', async ({ env, p }) =>
  json((await env.DB.prepare('SELECT * FROM automations WHERE board_id = ? ORDER BY id').bind(Number(p[0])).all<Automation>()).results));

route('POST', '/api/boards/:id/automations', async ({ req, env, user, p }) => {
  const boardId = Number(p[0]);
  await must(env.DB.prepare('SELECT id FROM boards WHERE id = ?').bind(boardId).first(), 'Board');
  const r = await parseRule(env, boardId, await body(req));
  if ('error' in r) throw new HttpError(400, r.error);
  const res = await env.DB.prepare(
    'INSERT INTO automations (board_id, trigger_type, trigger_value, action_type, action_field, action_value, enabled, created_by) VALUES (?,?,?,?,?,?,?,?)',
  ).bind(boardId, r.trigger_type, r.trigger_value, r.action_type, r.action_field, r.action_value, r.enabled, user.email).run();
  const id = Number(res.meta.last_row_id);
  await audit(env, user.email, 'create', 'automation', id, r).run();
  return json(await env.DB.prepare('SELECT * FROM automations WHERE id = ?').bind(id).first<Automation>(), 201);
});

route('PATCH', '/api/automations/:id', async ({ req, env, user, p }) => {
  const id = Number(p[0]); const b = await body(req);
  await must(env.DB.prepare('SELECT id FROM automations WHERE id = ?').bind(id).first(), 'Automation');
  if (typeof b.enabled !== 'boolean') throw new HttpError(400, 'enabled must be true or false');
  await env.DB.batch([
    env.DB.prepare('UPDATE automations SET enabled = ? WHERE id = ?').bind(b.enabled ? 1 : 0, id),
    audit(env, user.email, 'update', 'automation', id, b),
  ]);
  return json(await env.DB.prepare('SELECT * FROM automations WHERE id = ?').bind(id).first<Automation>());
});

route('DELETE', '/api/automations/:id', async ({ env, user, p }) => {
  const id = Number(p[0]);
  await must(env.DB.prepare('SELECT id FROM automations WHERE id = ?').bind(id).first(), 'Automation');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM automation_runs WHERE automation_id = ?').bind(id),
    env.DB.prepare('DELETE FROM automations WHERE id = ?').bind(id),
    audit(env, user.email, 'delete', 'automation', id),
  ]);
  return json({ ok: true });
});

// ---- admin: email ----
route('GET', '/api/admin/email', async ({ env, user }) => {
  requireAdmin(user);
  const log = (await env.DB.prepare('SELECT * FROM notification_log ORDER BY id DESC LIMIT 100').all<NotificationLog>()).results;
  return json({ mode: env.EMAIL_MODE === 'live' ? 'live' : 'stub', from: env.EMAIL_FROM ?? null, appUrl: env.APP_URL ?? null, log });
});

route('POST', '/api/admin/test-email', async ({ env, user }) => {
  requireAdmin(user);
  const status = await deliver(env, { kind: 'test', to: user.email, subject: `${APP_NAME}: test email`,
    html: layout('Test email', '<p>If you can read this, email reminders are working.</p>') });
  return json({ status });
});

route('POST', '/api/admin/run-daily', async ({ env, user }) => {
  requireAdmin(user);
  const r = await runDaily(env);
  await audit(env, user.email, 'run', 'daily-job', null, r).run();
  return json(r);
});

route('GET', '/api/boards', async ({ env }) =>
  json((await env.DB.prepare('SELECT * FROM boards ORDER BY name').all<Board>()).results));

route('POST', '/api/boards', async ({ req, env, user }) => {
  const b = await body(req);
  const name = str(b.name, 'Board name', LIMITS.name);
  const description = b.description === undefined ? '' : str(b.description, 'Description', LIMITS.description, false);
  const r = await env.DB.prepare('INSERT INTO boards (name, description, owner_email) VALUES (?,?,?)').bind(name, description, user.email).run();
  const id = Number(r.meta.last_row_id);
  await env.DB.batch([
    ...DEFAULT_STATUSES.map(([label, colour, done], i) =>
      env.DB.prepare('INSERT INTO statuses (board_id, label, colour, sort_order, is_done) VALUES (?,?,?,?,?)').bind(id, label, colour, i, done)),
    env.DB.prepare('INSERT INTO groups (board_id, name, colour, sort_order) VALUES (?,?,?,0)').bind(id, 'New group', GROUP_COLOURS[0]),
    audit(env, user.email, 'create', 'board', id, { name }),
  ]);
  return json(await env.DB.prepare('SELECT * FROM boards WHERE id = ?').bind(id).first<Board>(), 201);
});

route('GET', '/api/boards/:id', async ({ env, p }) => {
  const id = Number(p[0]);
  const board = await must(env.DB.prepare('SELECT * FROM boards WHERE id = ?').bind(id).first<Board>(), 'Board');
  const [groups, statuses, tasks] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM groups WHERE board_id = ? ORDER BY sort_order, id').bind(id),
    env.DB.prepare('SELECT * FROM statuses WHERE board_id = ? ORDER BY sort_order, id').bind(id),
    env.DB.prepare('SELECT * FROM tasks WHERE board_id = ? ORDER BY sort_order, id').bind(id),
  ]);
  return json({ board, groups: groups.results as unknown as Group[], statuses: statuses.results as unknown as Status[], tasks: tasks.results as unknown as Task[] });
});

route('PATCH', '/api/boards/:id', async ({ req, env, user, p }) => {
  const id = Number(p[0]); const b = await body(req);
  await must(env.DB.prepare('SELECT id FROM boards WHERE id = ?').bind(id).first(), 'Board');
  const sets: string[] = []; const vals: unknown[] = [];
  if (b.name !== undefined) { sets.push('name = ?'); vals.push(str(b.name, 'Board name', LIMITS.name)); }
  if (b.description !== undefined) { sets.push('description = ?'); vals.push(str(b.description, 'Description', LIMITS.description, false)); }
  if (!sets.length) throw new HttpError(400, 'Nothing to update');
  await env.DB.batch([
    env.DB.prepare(`UPDATE boards SET ${sets.join(', ')}, updated_at = datetime('now') WHERE id = ?`).bind(...vals, id),
    audit(env, user.email, 'update', 'board', id, b),
  ]);
  return json(await env.DB.prepare('SELECT * FROM boards WHERE id = ?').bind(id).first<Board>());
});

route('DELETE', '/api/boards/:id', async ({ env, user, p }) => {
  const id = Number(p[0]);
  if (user.role !== 'admin') throw new HttpError(403, 'Only admins can delete boards');
  await must(env.DB.prepare('SELECT id FROM boards WHERE id = ?').bind(id).first(), 'Board');
  // Explicit child deletes so we don't depend on PRAGMA foreign_keys.
  await env.DB.batch([
    env.DB.prepare('DELETE FROM updates WHERE task_id IN (SELECT id FROM tasks WHERE board_id = ?)').bind(id),
    env.DB.prepare('DELETE FROM automation_runs WHERE automation_id IN (SELECT id FROM automations WHERE board_id = ?)').bind(id),
    env.DB.prepare('DELETE FROM automations WHERE board_id = ?').bind(id),
    env.DB.prepare('DELETE FROM tasks WHERE board_id = ?').bind(id),
    env.DB.prepare('DELETE FROM groups WHERE board_id = ?').bind(id),
    env.DB.prepare('DELETE FROM statuses WHERE board_id = ?').bind(id),
    env.DB.prepare('DELETE FROM boards WHERE id = ?').bind(id),
    audit(env, user.email, 'delete', 'board', id),
  ]);
  return json({ ok: true });
});

route('POST', '/api/boards/:id/groups', async ({ req, env, user, p }) => {
  const boardId = Number(p[0]); const b = await body(req);
  await must(env.DB.prepare('SELECT id FROM boards WHERE id = ?').bind(boardId).first(), 'Board');
  const name = str(b.name, 'Group name', LIMITS.name);
  const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM groups WHERE board_id = ?').bind(boardId).first<{ n: number }>())!.n;
  const colour = typeof b.colour === 'string' && /^#[0-9a-f]{6}$/i.test(b.colour) ? b.colour : GROUP_COLOURS[n % GROUP_COLOURS.length];
  // New groups go to the top, as users expect.
  await env.DB.prepare('UPDATE groups SET sort_order = sort_order + 1 WHERE board_id = ?').bind(boardId).run();
  const r = await env.DB.prepare('INSERT INTO groups (board_id, name, colour, sort_order) VALUES (?,?,?,0)').bind(boardId, name, colour).run();
  const id = Number(r.meta.last_row_id);
  await audit(env, user.email, 'create', 'group', id, { name }).run();
  return json(await env.DB.prepare('SELECT * FROM groups WHERE id = ?').bind(id).first<Group>(), 201);
});

route('POST', '/api/boards/:id/groups/reorder', async ({ req, env, user, p }) => {
  const boardId = Number(p[0]); const list = ids((await body(req)).ids);
  await env.DB.batch([
    ...list.map((gid, i) => env.DB.prepare('UPDATE groups SET sort_order = ? WHERE id = ? AND board_id = ?').bind(i, gid, boardId)),
    audit(env, user.email, 'reorder', 'groups', boardId, list),
  ]);
  return json({ ok: true });
});

route('PATCH', '/api/groups/:id', async ({ req, env, user, p }) => {
  const id = Number(p[0]); const b = await body(req);
  await must(env.DB.prepare('SELECT id FROM groups WHERE id = ?').bind(id).first(), 'Group');
  const sets: string[] = []; const vals: unknown[] = [];
  if (b.name !== undefined) { sets.push('name = ?'); vals.push(str(b.name, 'Group name', LIMITS.name)); }
  if (b.colour !== undefined) {
    if (typeof b.colour !== 'string' || !/^#[0-9a-f]{6}$/i.test(b.colour)) throw new HttpError(400, 'colour must be #rrggbb');
    sets.push('colour = ?'); vals.push(b.colour);
  }
  if (!sets.length) throw new HttpError(400, 'Nothing to update');
  await env.DB.batch([
    env.DB.prepare(`UPDATE groups SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id),
    audit(env, user.email, 'update', 'group', id, b),
  ]);
  return json(await env.DB.prepare('SELECT * FROM groups WHERE id = ?').bind(id).first<Group>());
});

route('DELETE', '/api/groups/:id', async ({ env, user, p }) => {
  const id = Number(p[0]);
  await must(env.DB.prepare('SELECT id FROM groups WHERE id = ?').bind(id).first(), 'Group');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM updates WHERE task_id IN (SELECT id FROM tasks WHERE group_id = ?)').bind(id),
    env.DB.prepare('DELETE FROM automation_runs WHERE task_id IN (SELECT id FROM tasks WHERE group_id = ?)').bind(id),
    env.DB.prepare('DELETE FROM tasks WHERE group_id = ?').bind(id),
    env.DB.prepare('DELETE FROM groups WHERE id = ?').bind(id),
    audit(env, user.email, 'delete', 'group', id),
  ]);
  return json({ ok: true });
});

route('POST', '/api/groups/:id/tasks', async ({ req, env, user, p }) => {
  const groupId = Number(p[0]); const b = await body(req);
  const group = await must(env.DB.prepare('SELECT * FROM groups WHERE id = ?').bind(groupId).first<Group>(), 'Group');
  const name = str(b.name, 'Task name', LIMITS.name);
  const next = (await env.DB.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM tasks WHERE group_id = ?').bind(groupId).first<{ n: number }>())!.n;
  const status = await env.DB.prepare('SELECT id FROM statuses WHERE board_id = ? ORDER BY sort_order LIMIT 1').bind(group.board_id).first<{ id: number }>();
  const r = await env.DB.prepare(
    'INSERT INTO tasks (board_id, group_id, name, status_id, sort_order, created_by, updated_by) VALUES (?,?,?,?,?,?,?)',
  ).bind(group.board_id, groupId, name, status?.id ?? null, next, user.email, user.email).run();
  const id = Number(r.meta.last_row_id);
  await audit(env, user.email, 'create', 'task', id, { name }).run();
  return json(await env.DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first<Task>(), 201);
});

route('PATCH', '/api/tasks/:id', async ({ req, env, user, p }) => {
  const id = Number(p[0]); const b = await body(req);
  const task = await must(env.DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first<Task>(), 'Task');
  const sets: string[] = []; const vals: unknown[] = [];
  const set = (col: string, v: unknown) => { sets.push(`${col} = ?`); vals.push(v); };
  if (b.name !== undefined) set('name', str(b.name, 'Task name', LIMITS.name));
  if (b.notes !== undefined) set('notes', str(b.notes, 'Notes', LIMITS.notes, false));
  if (b.priority !== undefined) {
    if (b.priority !== null && !['High', 'Medium', 'Low'].includes(b.priority as string)) throw new HttpError(400, 'Invalid priority');
    set('priority', b.priority);
  }
  if (b.start_date !== undefined) set('start_date', date(b.start_date, 'Start date'));
  if (b.due_date !== undefined) set('due_date', date(b.due_date, 'Due date'));
  if (b.owner_email !== undefined) {
    if (b.owner_email !== null && !(await env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(b.owner_email).first()))
      throw new HttpError(400, 'Owner must be a listed user');
    set('owner_email', b.owner_email);
  }
  if (b.status_id !== undefined) {
    if (b.status_id !== null && !(await env.DB.prepare('SELECT 1 FROM statuses WHERE id = ? AND board_id = ?').bind(b.status_id, task.board_id).first()))
      throw new HttpError(400, 'Invalid status');
    set('status_id', b.status_id);
    const done = b.status_id !== null && !!(await env.DB.prepare('SELECT is_done FROM statuses WHERE id = ?').bind(b.status_id).first<{ is_done: number }>())?.is_done;
    if (!done) set('completed_at', null);
    else if (!task.completed_at) { sets.push("completed_at = datetime('now')"); }
  }
  if (b.group_id !== undefined) {
    if (!(await env.DB.prepare('SELECT 1 FROM groups WHERE id = ? AND board_id = ?').bind(b.group_id, task.board_id).first()))
      throw new HttpError(400, 'Invalid group');
    set('group_id', b.group_id);
  }
  if (!sets.length) throw new HttpError(400, 'Nothing to update');
  const start = b.start_date !== undefined ? (b.start_date || null) : task.start_date;
  const due = b.due_date !== undefined ? (b.due_date || null) : task.due_date;
  if (start && due && start > due) throw new HttpError(400, 'Start date must be on or before due date');
  await env.DB.batch([
    env.DB.prepare(`UPDATE tasks SET ${sets.join(', ')}, updated_by = ?, updated_at = datetime('now') WHERE id = ?`).bind(...vals, user.email, id),
    audit(env, user.email, 'update', 'task', id, b),
  ]);
  const after = (await env.DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first<Task>())!;
  const fired = await runEventAutomations(env, user.email, task, after, brisbaneToday());
  return json(fired ? await env.DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first<Task>() : after);
});

route('DELETE', '/api/tasks/:id', async ({ env, user, p }) => {
  const id = Number(p[0]);
  const task = await must(env.DB.prepare('SELECT name FROM tasks WHERE id = ?').bind(id).first<{ name: string }>(), 'Task');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM updates WHERE task_id = ?').bind(id),
    env.DB.prepare('DELETE FROM automation_runs WHERE task_id = ?').bind(id),
    env.DB.prepare('DELETE FROM tasks WHERE id = ?').bind(id),
    audit(env, user.email, 'delete', 'task', id, { name: task.name }),
  ]);
  return json({ ok: true });
});

// Move/reorder: sets the full order of one group (task may come from another group on the same board).
route('POST', '/api/groups/:id/tasks/reorder', async ({ req, env, user, p }) => {
  const groupId = Number(p[0]); const list = ids((await body(req)).ids);
  const group = await must(env.DB.prepare('SELECT * FROM groups WHERE id = ?').bind(groupId).first<Group>(), 'Group');
  await env.DB.batch([
    ...list.map((tid, i) => env.DB.prepare(
      "UPDATE tasks SET group_id = ?, sort_order = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ? AND board_id = ?",
    ).bind(groupId, i, user.email, tid, group.board_id)),
    audit(env, user.email, 'reorder', 'tasks', groupId, list),
  ]);
  return json({ ok: true });
});

route('GET', '/api/tasks/:id/updates', async ({ env, p }) =>
  json((await env.DB.prepare('SELECT * FROM updates WHERE task_id = ? ORDER BY created_at DESC, id DESC').bind(Number(p[0])).all<Update>()).results));

route('POST', '/api/tasks/:id/updates', async ({ req, env, user, p }) => {
  const taskId = Number(p[0]);
  await must(env.DB.prepare('SELECT id FROM tasks WHERE id = ?').bind(taskId).first(), 'Task');
  const text = str((await body(req)).text, 'Update', LIMITS.update);
  const r = await env.DB.prepare('INSERT INTO updates (task_id, author_email, text) VALUES (?,?,?)').bind(taskId, user.email, text).run();
  const id = Number(r.meta.last_row_id);
  await audit(env, user.email, 'create', 'update', id, { task_id: taskId }).run();
  return json(await env.DB.prepare('SELECT * FROM updates WHERE id = ?').bind(id).first<Update>(), 201);
});

export async function handleApi(req: Request, env: Env): Promise<Response> {
  try {
    const path = new URL(req.url).pathname.replace(/\/$/, '');
    const match = routes.find(([m, re]) => m === req.method && re.test(path));
    if (!match) {
      if (routes.some(([, re]) => re.test(path))) throw new HttpError(405, 'Method not allowed');
      throw new HttpError(404, 'Not found');
    }
    const user = await currentUser(req, env);
    return await match[2]({ req, env, user, p: path.match(match[1])!.slice(1) });
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: 'Server error' }, 500);
  }
}
