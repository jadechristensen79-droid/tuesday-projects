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

beforeEach(() => { env = { DB: makeDb(), DEV_USER_EMAIL: ADMIN }; });

describe('auth', () => {
  it('fails closed when sign-in is not configured', async () => { env = { DB: env.DB }; expect((await call('GET', '/api/me')).status).toBe(503); });
  it('rejects unlisted email', async () => expect((await call('GET', '/api/me', undefined, 'x@evil.com')).status).toBe(403));
  it('accepts a listed user (case-insensitive)', async () => {
    const r = await call('GET', '/api/me', undefined, 'Demo.Admin@Example.com');
    expect(r.status).toBe(200); expect(r.data.role).toBe('admin');
  });
  it('uses DEV_USER_EMAIL when no header', async () => {
    env = { ...env, DEV_USER_EMAIL: MEMBER };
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

// ---- Phase 4 ----
import { runDaily, buildMime, nextWorkingDay } from '../server/notify';
const logRows = () => env.DB.prepare('SELECT * FROM notification_log ORDER BY id').all<any>().then((r) => r.results);
const at = (iso: string) => new Date(iso + 'T00:00:00+10:00'); // midnight Brisbane

describe('automations', () => {
  it('validates rules', async () => {
    expect((await call('POST', '/api/boards/1/automations', { trigger_type: 'status_changed', trigger_value: 999, action_type: 'email_owner' })).status).toBe(400);
    expect((await call('POST', '/api/boards/1/automations', { trigger_type: 'task_assigned', action_type: 'set_date', action_field: 'x', action_value: 1 })).status).toBe(400);
    expect((await call('POST', '/api/boards/1/automations', { trigger_type: 'status_changed', trigger_value: 3, action_type: 'set_status', action_value: 3 })).status).toBe(400);
    expect((await call('POST', '/api/boards/1/automations', { trigger_type: 'task_assigned', action_type: 'email_owner' })).status).toBe(201);
  });
  it('emails the new owner on assignment, but not when you assign yourself', async () => {
    await call('POST', '/api/boards/1/automations', { trigger_type: 'task_assigned', action_type: 'email_owner' });
    await call('PATCH', '/api/tasks/6', { owner_email: MEMBER });
    await call('PATCH', '/api/tasks/2', { owner_email: ADMIN });
    const rows = await logRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'automation', to_email: MEMBER, status: 'stubbed' });
    expect(rows[0].body_html).toContain('#board/1/task/6');
  });
  it('status change can set another status and a date, without chaining', async () => {
    await call('POST', '/api/boards/1/automations', { trigger_type: 'status_changed', trigger_value: 3, action_type: 'set_date', action_field: 'due_date', action_value: 2 });
    await call('POST', '/api/boards/1/automations', { trigger_type: 'status_changed', trigger_value: 2, action_type: 'set_status', action_value: 3 });
    // stuck -> rule 1 sets due date; set_status rule is for status 2 only
    await call('PATCH', '/api/tasks/1', { status_id: 1 });
    const t = (await call('PATCH', '/api/tasks/1', { status_id: 2 })).data;
    expect(t.status_id).toBe(3);           // rule 2 fired
    expect(t.updated_by).toBe('automation');
    expect(t.due_date).toBe('2026-12-10'); // rule 1 did NOT chain off the automation's change
  });
  it('disabled rules do not fire; delete works', async () => {
    const r = (await call('POST', '/api/boards/1/automations', { trigger_type: 'task_assigned', action_type: 'email_owner', enabled: false })).data;
    await call('PATCH', '/api/tasks/6', { owner_email: MEMBER });
    expect(await logRows()).toHaveLength(0);
    expect((await call('PATCH', `/api/automations/${r.id}`, { enabled: true })).data.enabled).toBe(1);
    expect((await call('DELETE', `/api/automations/${r.id}`)).status).toBe(200);
    expect((await call('GET', '/api/boards/1/automations')).data).toEqual([]);
  });
});

describe('scheduled emails', () => {
  it('next working day skips the weekend', () => {
    expect(nextWorkingDay('2026-12-11')).toBe('2026-12-14'); // Fri -> Mon
    expect(nextWorkingDay('2026-12-09')).toBe('2026-12-10');
  });
  it('daily reminders: only users with overdue/due-soon tasks, respecting opt-out', async () => {
    // Wed 9 Dec 2026. Seed due dates: t1 10/12 (alex), t2 11/12 (sam), t3 05/12 overdue (kim), t4 18/12 (lee), t5 19/12 (admin)
    await call('PATCH', '/api/me', { reminders_enabled: false }, 'sam.manager@example.com');
    const r = await runDaily(env, at('2026-12-09'));
    expect(r).toMatchObject({ today: '2026-12-09', daily: 2, weekly: 0 });
    const rows = await logRows();
    expect(rows.map((x: any) => x.to_email).sort()).toEqual(['alex.manager@example.com', 'kim.manager@example.com']);
    expect(rows.find((x: any) => x.to_email.startsWith('kim')).subject).toContain('1 overdue');
  });
  it('Monday also sends the weekly summary to everyone opted in', async () => {
    const r = await runDaily(env, at('2026-12-14'));
    expect(r.weekly).toBe(5);
    const weekly = (await logRows()).filter((x: any) => x.kind === 'weekly');
    expect(weekly[0].body_html).toContain('Kim Manager');
  });
  it('weekends send nothing', async () => {
    expect(await runDaily(env, at('2026-12-12'))).toMatchObject({ daily: 0, weekly: 0 });
    expect(await logRows()).toHaveLength(0);
  });
  it('due_approaching fires once per task and due date', async () => {
    await call('POST', '/api/boards/1/automations', { trigger_type: 'due_approaching', trigger_value: 2, action_type: 'email_owner' });
    const a = await runDaily(env, at('2026-12-09'));
    expect(a.automations).toBe(2); // t1 (10/12) and t2 (11/12); t3 overdue is excluded
    const b = await runDaily(env, at('2026-12-10'));
    expect(b.automations).toBe(0);
  });
  it('live mode uses the mailer and records failures', async () => {
    const sent: any[] = [];
    env = { ...env, EMAIL_MODE: 'live', EMAIL_FROM: 'tasks@example.com', mailer: async (m) => { sent.push(m); } };
    expect((await call('POST', '/api/admin/test-email')).data.status).toBe('sent');
    expect(sent[0].raw).toContain('Subject: Tuesday Projects: test email');
    env = { ...env, mailer: async () => { throw new Error('boom'); } };
    expect((await call('POST', '/api/admin/test-email')).data.status).toBe('failed');
    const log = (await call('GET', '/api/admin/email')).data;
    expect(log.mode).toBe('live'); expect(log.log[0].error).toBe('boom');
  });
  it('admin email endpoints are admin only', async () => {
    expect((await call('POST', '/api/admin/test-email', undefined, MEMBER)).status).toBe(403);
    expect((await call('POST', '/api/admin/run-daily', undefined, MEMBER)).status).toBe(403);
  });
  it('builds valid MIME with encoded non-ASCII subject', () => {
    const m = buildMime('a@x.com', 'Tuesday Projects', 'b@y.com', 'Due – soon', '<p>hi</p>');
    expect(m).toMatch(/^From: Tuesday Projects <a@x\.com>\r\n/);
    expect(m).toContain('Subject: =?UTF-8?B?');
    expect(m).toContain('Content-Transfer-Encoding: base64');
  });
});
