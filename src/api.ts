import type { Automation, Board, BoardDetail, Dashboard, NotificationLog, Group, MyWork, Task, Update, User } from '../shared/types';

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  me: () => req<User>('GET', '/api/me'),
  users: () => req<User[]>('GET', '/api/users'),
  addUser: (u: User) => req<User>('POST', '/api/users', u),
  updateUser: (u: Omit<Partial<User>, 'reminders_enabled'> & { email: string; reminders_enabled?: boolean }) => req<User>('PATCH', '/api/users', u),
  removeUser: (email: string) => req('DELETE', '/api/users', { email }),
  myWork: () => req<MyWork>('GET', '/api/my-work'),
  dashboard: (board: number | null, owner: string) => {
    const q = new URLSearchParams(); if (board) q.set('board', String(board)); if (owner) q.set('owner', owner);
    return req<Dashboard>('GET', '/api/dashboard?' + q);
  },
  updateMe: (b: { reminders_enabled: boolean }) => req<User>('PATCH', '/api/me', b),
  automations: (boardId: number) => req<Automation[]>('GET', `/api/boards/${boardId}/automations`),
  createAutomation: (boardId: number, a: Partial<Automation> & { enabled?: boolean }) => req<Automation>('POST', `/api/boards/${boardId}/automations`, a),
  toggleAutomation: (id: number, enabled: boolean) => req<Automation>('PATCH', `/api/automations/${id}`, { enabled }),
  deleteAutomation: (id: number) => req('DELETE', `/api/automations/${id}`),
  emailAdmin: () => req<{ mode: 'live' | 'stub'; from: string | null; appUrl: string | null; log: NotificationLog[] }>('GET', '/api/admin/email'),
  testEmail: () => req<{ status: string }>('POST', '/api/admin/test-email'),
  runDaily: () => req<{ today: string; daily: number; weekly: number; automations: number }>('POST', '/api/admin/run-daily'),
  boards: () => req<Board[]>('GET', '/api/boards'),
  createBoard: (name: string) => req<Board>('POST', '/api/boards', { name }),
  board: (id: number) => req<BoardDetail>('GET', `/api/boards/${id}`),
  updateBoard: (id: number, b: Partial<Pick<Board, 'name' | 'description'>>) => req<Board>('PATCH', `/api/boards/${id}`, b),
  deleteBoard: (id: number) => req('DELETE', `/api/boards/${id}`),
  createGroup: (boardId: number, name: string) => req<Group>('POST', `/api/boards/${boardId}/groups`, { name }),
  updateGroup: (id: number, g: Partial<Pick<Group, 'name' | 'colour'>>) => req<Group>('PATCH', `/api/groups/${id}`, g),
  deleteGroup: (id: number) => req('DELETE', `/api/groups/${id}`),
  reorderGroups: (boardId: number, ids: number[]) => req('POST', `/api/boards/${boardId}/groups/reorder`, { ids }),
  createTask: (groupId: number, name: string) => req<Task>('POST', `/api/groups/${groupId}/tasks`, { name }),
  updateTask: (id: number, t: Partial<Task>) => req<Task>('PATCH', `/api/tasks/${id}`, t),
  deleteTask: (id: number) => req('DELETE', `/api/tasks/${id}`),
  reorderTasks: (groupId: number, ids: number[]) => req('POST', `/api/groups/${groupId}/tasks/reorder`, { ids }),
  updates: (taskId: number) => req<Update[]>('GET', `/api/tasks/${taskId}/updates`),
  postUpdate: (taskId: number, text: string) => req<Update>('POST', `/api/tasks/${taskId}/updates`, { text }),
};
