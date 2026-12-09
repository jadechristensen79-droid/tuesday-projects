import { describe, it, expect, beforeEach } from 'vitest';
import { handleMcp } from '../server/mcp';
import type { Env } from '../server/api';
import { makeDb } from './d1';

const ADMIN = 'demo.admin@example.com';
const MEMBER = 'alex.manager@example.com';
let env: Env;

async function rpc(method: string, params?: unknown, email: string | null = ADMIN, id: number | null = 1) {
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  if (email) headers['cf-access-authenticated-user-email'] = email;
  const res = await handleMcp(new Request('http://x/mcp', { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', ...(id === null ? {} : { id }), method, params }) }), env);
  return { status: res.status, data: res.status === 202 ? null : await res.json() as any };
}
async function call(name: string, args: Record<string, unknown> = {}, email: string | null = ADMIN) {
  const r = await rpc('tools/call', { name, arguments: args }, email);
  const t = r.data.result.content[0].text as string;
  return { isError: !!r.data.result.isError, text: t, data: r.data.result.isError ? null : JSON.parse(t) };
}

beforeEach(() => { env = { DB: makeDb(), DEV_USER_EMAIL: ADMIN }; });

describe('mcp protocol', () => {
  it('initializes and negotiates version', async () => {
    const r = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    expect(r.data.result.protocolVersion).toBe('2025-06-18');
    expect(r.data.result.capabilities.tools).toBeDefined();
  });
  it('accepts notifications with 202', async () => expect((await rpc('notifications/initialized', undefined, ADMIN, null)).status).toBe(202));
  it('lists tools with schemas and marks deletes destructive', async () => {
    const tools = (await rpc('tools/list')).data.result.tools as any[];
    expect(tools.map((t) => t.name)).toContain('create_task');
    expect(tools.find((t) => t.name === 'delete_task').annotations.destructiveHint).toBe(true);
    expect(tools.every((t) => t.inputSchema.type === 'object' && !('run' in t))).toBe(true);
  });
  it('rejects GET', async () => expect((await handleMcp(new Request('http://x/mcp'), env)).status).toBe(405));
  it('rejects unlisted users', async () => expect((await rpc('tools/list', undefined, 'x@evil.com')).status).toBe(403));
  it('fails closed without sign-in config', async () => { env = { DB: env.DB }; expect((await rpc('tools/list')).status).toBe(503); });
  it('unknown method errors', async () => expect((await rpc('foo/bar')).data.error.code).toBe(-32601));
});

describe('mcp tools', () => {
  it('creates a task on a board with status, dates (AU format) and priority', async () => {
    const boards = (await call('list_boards')).data;
    const t = (await call('create_task', { board_id: boards[0].id, name: 'From Claude', status: 'working on it', due_date: '24/12/2026', priority: 'High' })).data;
    expect(t.due_date).toBe('2026-12-24'); expect(t.priority).toBe('High');
    const b = (await call('get_board', { board_id: boards[0].id })).data;
    expect(b.tasks.find((x: any) => x.id === t.id).status).toBe('Working on it');
  });
  it('updates, comments, searches and deletes', async () => {
    const board = (await call('create_board', { name: 'MCP test' })).data;
    const t = (await call('create_task', { board_id: board.id, name: 'Alpha task' })).data;
    expect((await call('update_task', { task_id: t.id, owner_email: MEMBER, due_date: '2020-01-01' })).data.owner_email).toBe(MEMBER);
    await call('add_task_update', { task_id: t.id, text: 'Progress note' });
    expect((await call('list_task_updates', { task_id: t.id })).data[0].text).toBe('Progress note');
    const fr = await call('search_tasks', { query: 'alpha', overdue: true }); if (fr.isError) throw new Error(fr.text); const found = fr.data;
    expect(found.tasks.map((x: any) => x.id)).toContain(t.id);
    await call('update_task', { task_id: t.id, status: 'Done' });
    expect((await call('search_tasks', { query: 'alpha' })).data.count).toBe(0);
    expect((await call('search_tasks', { query: 'alpha', include_done: true })).data.count).toBe(1);
    await call('delete_task', { task_id: t.id });
    expect((await call('update_task', { task_id: t.id, name: 'x' })).isError).toBe(true);
  });
  it('reports validation errors as tool errors', async () => {
    const boards = (await call('list_boards')).data;
    const r = await call('create_task', { board_id: boards[0].id, name: 'x', status: 'Nope' });
    expect(r.isError).toBe(true); expect(r.text).toMatch(/Unknown status/);
    expect((await call('create_task', { board_id: boards[0].id, name: 'a'.repeat(201) })).isError).toBe(true);
  });
  it('keeps app permissions: members cannot delete boards', async () => {
    const board = (await call('create_board', { name: 'Keep' })).data;
    const r = await call('delete_board', { board_id: board.id }, MEMBER);
    expect(r.isError).toBe(true);
  });
  it('manages groups', async () => {
    const board = (await call('create_board', { name: 'G' })).data;
    const g = (await call('create_group', { board_id: board.id, name: 'Urgent' })).data;
    expect((await call('update_group', { group_id: g.id, name: 'Urgent items' })).data.name).toBe('Urgent items');
    expect((await call('delete_group', { group_id: g.id })).data.ok).toBe(true);
  });
  it('returns dashboard figures', async () => {
    const d = (await call('get_dashboard')).data;
    expect(d.totals).toBeDefined();
  });
});
