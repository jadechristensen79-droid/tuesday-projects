import { describe, it, expect, beforeEach } from 'vitest';
import { handleApi, type Env } from '../server/api';
import { makeDb } from './d1';

const ADMIN = 'demo.admin@example.com';
const MEMBER = 'alex.manager@example.com';
let env: Env;

async function call(method: string, path: string, body?: unknown, email: string | null = ADMIN) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (email) headers['cf-access-authenticated-user-email'] = email;
  const res = await handleApi(new Request('http://x' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: res.status, data: await res.json() as any };
}

beforeEach(() => { env = { DB: makeDb() }; });

describe('auth', () => {
  it('rejects missing identity', async () => expect((await call('GET', '/api/me', undefined, null)).status).toBe(401));
  it('rejects unlisted email', async () => expect((await call('GET', '/api/me', undefined, 'x@evil.com')).status).toBe(403));
  it('accepts a listed user (case-insensitive)', async () => {
    const r = await call('GET', '/api/me', undefined, 'Demo.Admin@Example.com');
    expect(r.status).toBe(200); expect(r.data.role).toBe('admin');
  });
  it('uses DEV_USER_EMAIL when no header', async () => {
    env.DEV_USER_EMAIL = MEMBER;
    expect((await call('GET', '/api/me', undefined, null)).data.email).toBe(MEMBER);
  });
});

describe('boards', () => {
  it('creates a board with default statuses and a group', async () => {
    const r = await call('POST', '/api/boards', { name: 'New' });
    expect(r.status).toBe(201);
    const d = (await call('GET', `/api/boards/${r.data.id}`)).data;
    expect(d.statuses.map((s: any) => s.label)).toEqual(['Not started', 'Working on it', 'Stuck', 'Done']);
    expect(d.groups).toHaveLength(1);
  });
  it('enforces name limit', async () => expect((await call('POST', '/api/boards', { name: 'a'.repeat(201) })).status).toBe(400));
  it('only admins delete boards', async () => {
    expect((await call('DELETE', '/api/boards/1', undefined, MEMBER)).status).toBe(403);
    expect((await call('DELETE', '/api/boards/1')).status).toBe(200);
    expect((await call('GET', '/api/boards/1')).status).toBe(404);
  });
  it('404s unknown routes and 405s wrong methods', async () => {
    expect((await call('GET', '/api/nope')).status).toBe(404);
    expect((await call('PUT', '/api/boards/1')).status).toBe(405);
  });
});

describe('tasks', () => {
  it('creates a task at end of group with first status', async () => {
    const r = await call('POST', '/api/groups/1/tasks', { name: 'T' });
    expect(r.status).toBe(201); expect(r.data.sort_order).toBe(3); expect(r.data.status_id).toBe(1);
  });
  it('updates fields and validates', async () => {
    const ok = await call('PATCH', '/api/tasks/1', { priority: 'Low', owner_email: MEMBER, due_date: '2026-12-31', notes: 'n' });
    expect(ok.status).toBe(200); expect(ok.data.priority).toBe('Low'); expect(ok.data.updated_by).toBe(ADMIN);
    expect((await call('PATCH', '/api/tasks/1', { priority: 'Urgent' })).status).toBe(400);
    expect((await call('PATCH', '/api/tasks/1', { owner_email: 'nobody@example.com' })).status).toBe(400);
    expect((await call('PATCH', '/api/tasks/1', { notes: 'x'.repeat(1001) })).status).toBe(400);
    expect((await call('PATCH', '/api/tasks/1', { due_date: '31/12/2026' })).status).toBe(400);
    expect((await call('PATCH', '/api/tasks/1', { start_date: '2027-01-05', due_date: '2027-01-01' })).status).toBe(400);
  });
  it('rejects a status from another board', async () => {
    const b = (await call('POST', '/api/boards', { name: 'Other' })).data;
    const other = (await call('GET', `/api/boards/${b.id}`)).data.statuses[0].id;
    expect((await call('PATCH', '/api/tasks/1', { status_id: other })).status).toBe(400);
  });
  it('reorders and moves tasks between groups', async () => {
    expect((await call('POST', '/api/groups/2/tasks/reorder', { ids: [2, 4, 5] })).status).toBe(200);
    const tasks = (await call('GET', '/api/boards/1')).data.tasks;
    const t2 = tasks.find((t: any) => t.id === 2);
    expect(t2.group_id).toBe(2); expect(t2.sort_order).toBe(0);
  });
  it('deletes tasks with their updates', async () => {
    await call('POST', '/api/tasks/1/updates', { text: 'hi' });
    expect((await call('DELETE', '/api/tasks/1')).status).toBe(200);
    expect((await call('GET', '/api/tasks/1/updates')).data).toEqual([]);
  });
});

describe('groups and updates', () => {
  it('adds a group at the top and reorders', async () => {
    const g = (await call('POST', '/api/boards/1/groups', { name: 'Urgent' })).data;
    let groups = (await call('GET', '/api/boards/1')).data.groups;
    expect(groups[0].id).toBe(g.id);
    await call('POST', '/api/boards/1/groups/reorder', { ids: [3, 2, 1, g.id] });
    groups = (await call('GET', '/api/boards/1')).data.groups;
    expect(groups.map((x: any) => x.id)).toEqual([3, 2, 1, g.id]);
  });
  it('posts and lists updates newest first', async () => {
    await call('POST', '/api/tasks/1/updates', { text: 'first' });
    await call('POST', '/api/tasks/1/updates', { text: 'second' }, MEMBER);
    const u = (await call('GET', '/api/tasks/1/updates')).data;
    expect(u.map((x: any) => x.text)).toEqual(['second', 'first']);
    expect((await call('POST', '/api/tasks/1/updates', { text: '  ' })).status).toBe(400);
  });
  it('writes an audit log row for each change', async () => {
    await call('PATCH', '/api/tasks/1', { name: 'Renamed' });
    const row = await env.DB.prepare("SELECT * FROM audit_log WHERE entity = 'task' AND entity_id = 1").first<any>();
    expect(row.actor_email).toBe(ADMIN); expect(row.action).toBe('update');
  });
});

describe('admin users', () => {
  it('only admins manage users', async () => {
    expect((await call('POST', '/api/users', { email: 'new@example.com', name: 'New' }, MEMBER)).status).toBe(403);
  });
  it('adds, renames, promotes and removes a user', async () => {
    const a = await call('POST', '/api/users', { email: 'New.Person@Example.com', name: 'New Person' });
    expect(a.status).toBe(201); expect(a.data.email).toBe('new.person@example.com'); expect(a.data.role).toBe('member');
    expect((await call('POST', '/api/users', { email: 'new.person@example.com', name: 'Dup' })).status).toBe(409);
    expect((await call('POST', '/api/users', { email: 'bad', name: 'X' })).status).toBe(400);
    expect((await call('PATCH', '/api/users', { email: 'new.person@example.com', name: 'Renamed', role: 'admin' })).data.role).toBe('admin');
    expect((await call('DELETE', '/api/users', { email: 'new.person@example.com' })).status).toBe(200);
    expect((await call('GET', '/api/me', undefined, 'new.person@example.com')).status).toBe(403);
  });
  it('prevents self-removal and self-demotion', async () => {
    expect((await call('DELETE', '/api/users', { email: ADMIN })).status).toBe(400);
    expect((await call('PATCH', '/api/users', { email: ADMIN, role: 'member' })).status).toBe(400);
  });
  it('unassigns tasks of a removed user', async () => {
    await call('DELETE', '/api/users', { email: MEMBER });
    const t = (await call('GET', '/api/boards/1')).data.tasks.find((x: any) => x.id === 1);
    expect(t.owner_email).toBeNull();
  });
});

describe('my work', () => {
  it('returns only my tasks across boards, with their statuses', async () => {
    const r = (await call('GET', '/api/my-work', undefined, MEMBER)).data;
    expect(r.tasks.length).toBeGreaterThan(0);
    expect(r.tasks.every((t: any) => t.owner_email === MEMBER)).toBe(true);
    expect(r.statuses.every((s: any) => s.board_id === 1)).toBe(true);
    expect(r.boards[0].name).toBe('Demo Program Board');
  });
});

describe('completed_at and dashboard', () => {
  it('stamps completed_at on done and clears it on reopen', async () => {
    let t = (await call('PATCH', '/api/tasks/1', { status_id: 4 })).data;
    expect(t.completed_at).toBeTruthy();
    t = (await call('PATCH', '/api/tasks/1', { status_id: 2 })).data;
    expect(t.completed_at).toBeNull();
  });
  it('seeded done task has a completion date', async () => {
    const t = (await call('GET', '/api/boards/1')).data.tasks.find((x: any) => x.id === 6);
    expect(t.completed_at).toBeTruthy();
  });
  it('summarises the board', async () => {
    const d = (await call('GET', '/api/dashboard?board=1')).data;
    expect(d.totals.total).toBe(6);
    expect(d.totals.open).toBe(5);
    expect(d.byStatus.map((s: any) => s.label)).toEqual(['Not started', 'Working on it', 'Stuck', 'Done']);
    expect(d.byStatus.reduce((n: number, s: any) => n + s.count, 0)).toBe(6);
    expect(d.completedPerWeek).toHaveLength(8);
    expect(d.completedPerWeek[7].weekStart).toBe(d.weekStart);
    expect(d.completedPerWeek.reduce((n: number, w: any) => n + w.count, 0)).toBe(1);
    const open = d.byOwner.reduce((n: number, o: any) => n + o.open, 0);
    expect(open).toBe(5);
  });
  it('counts overdue against Brisbane today', async () => {
    await call('PATCH', '/api/tasks/2', { start_date: '2000-01-01', due_date: '2000-01-02' });
    const d = (await call('GET', '/api/dashboard')).data;
    const expected = (await call('GET', '/api/boards/1')).data.tasks
      .filter((t: any) => t.status_id !== 4 && t.due_date && t.due_date < d.today).length;
    expect(d.totals.overdue).toBe(expected);
    expect(d.totals.overdue).toBeGreaterThanOrEqual(1);
  });
  it('filters by owner', async () => {
    const d = (await call('GET', `/api/dashboard?owner=${encodeURIComponent(MEMBER)}`)).data;
    expect(d.totals.total).toBe(1);
    expect(d.byOwner).toHaveLength(1);
    expect((await call('GET', '/api/dashboard?owner=-')).data.totals.total).toBe(1);
  });
});
