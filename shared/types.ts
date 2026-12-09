export type Priority = 'High' | 'Medium' | 'Low';

export interface User { email: string; name: string; role: 'admin' | 'member' }
export interface Board { id: number; name: string; description: string; owner_email: string; created_at: string; updated_at: string }
export interface Group { id: number; board_id: number; name: string; colour: string; sort_order: number }
export interface Status { id: number; board_id: number; label: string; colour: string; sort_order: number; is_done: number }
export interface Task {
  id: number; board_id: number; group_id: number; name: string;
  owner_email: string | null; status_id: number | null; priority: Priority | null;
  start_date: string | null; due_date: string | null; notes: string; sort_order: number; completed_at: string | null;
  created_by: string; created_at: string; updated_by: string; updated_at: string;
}
export interface Update { id: number; task_id: number; author_email: string; text: string; created_at: string }
export interface BoardDetail { board: Board; groups: Group[]; statuses: Status[]; tasks: Task[] }

export const LIMITS = { name: 200, notes: 1000, description: 1000, update: 1000 } as const;
export interface MyWork { tasks: Task[]; statuses: Status[]; boards: Pick<Board, 'id' | 'name'>[] }

export interface Dashboard {
  today: string; weekStart: string; weekEnd: string;
  totals: { total: number; open: number; overdue: number; dueThisWeek: number; completedThisWeek: number };
  byStatus: { label: string; colour: string; count: number; done: boolean }[];
  byOwner: { email: string | null; name: string; open: number; overdue: number; byStatus: Record<string, number> }[];
  completedPerWeek: { weekStart: string; count: number }[];
}
