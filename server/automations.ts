// Board automation rules: "When <trigger>, then <action>".
import type { Automation, Task } from '../shared/types';
import type { Env } from './api';
import { addDays, deliver, esc, fmtDate, layout, taskUrl, APP_NAME } from './notify';

export const AUTOMATION_ACTOR = 'automation';

/** Validates a rule body against the board's statuses. Returns a clean row or an error message. */
export async function parseRule(env: Env, boardId: number, b: Record<string, unknown>):
  Promise<{ error: string } | Omit<Automation, 'id' | 'created_by' | 'created_at' | 'board_id'>> {
  const isStatus = async (v: unknown) => Number.isInteger(v) && !!(await env.DB.prepare('SELECT 1 FROM statuses WHERE id = ? AND board_id = ?').bind(v, boardId).first());
  const days = (v: unknown, min: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= 365;
  let trigger_value: number | null = null;
  switch (b.trigger_type) {
    case 'status_changed': if (!(await isStatus(b.trigger_value))) return { error: 'Choose a status for the trigger' }; trigger_value = b.trigger_value as number; break;
    case 'due_approaching': if (!days(b.trigger_value, 0)) return { error: 'Days before due must be 0 to 365' }; trigger_value = b.trigger_value as number; break;
    case 'task_assigned': break;
    default: return { error: 'Unknown trigger' };
  }
  let action_field: Automation['action_field'] = null; let action_value: number | null = null;
  switch (b.action_type) {
    case 'email_owner': break;
    case 'set_status': if (!(await isStatus(b.action_value))) return { error: 'Choose a status for the action' }; action_value = b.action_value as number; break;
    case 'set_date':
      if (b.action_field !== 'start_date' && b.action_field !== 'due_date') return { error: 'Choose start or due date' };
      if (!days(b.action_value, 0)) return { error: 'Days from today must be 0 to 365' };
      action_field = b.action_field; action_value = b.action_value as number; break;
    default: return { error: 'Unknown action' };
  }
  if (b.trigger_type === 'status_changed' && b.action_type === 'set_status' && trigger_value === action_value) return { error: 'The action would repeat the trigger' };
  return { trigger_type: b.trigger_type, trigger_value, action_type: b.action_type, action_field, action_value, enabled: b.enabled === false ? 0 : 1 } as never;
}

/** Fires rules for an edit a person made. Changes made by automations never trigger further automations. */
export async function runEventAutomations(env: Env, actor: string, before: Task, after: Task, today: string): Promise<number> {
  const rules = (await env.DB.prepare('SELECT * FROM automations WHERE board_id = ? AND enabled = 1 ORDER BY id').bind(after.board_id).all<Automation>()).results;
  let fired = 0;
  for (const r of rules) {
    const hit =
      (r.trigger_type === 'status_changed' && before.status_id !== after.status_id && after.status_id === r.trigger_value) ||
      (r.trigger_type === 'task_assigned' && !!after.owner_email && before.owner_email?.toLowerCase() !== after.owner_email.toLowerCase());
    if (hit && (await applyAction(env, r, after.id, today, actor))) fired++;
  }
  return fired;
}

/** Daily: fire due_approaching rules for open tasks due within N days (once per task and due date). */
export async function runDueAutomations(env: Env, today: string): Promise<number> {
  const rules = (await env.DB.prepare("SELECT * FROM automations WHERE enabled = 1 AND trigger_type = 'due_approaching'").all<Automation>()).results;
  let fired = 0;
  for (const r of rules) {
    const tasks = (await env.DB.prepare(
      `SELECT t.id, t.due_date FROM tasks t LEFT JOIN statuses s ON s.id = t.status_id
       WHERE t.board_id = ? AND COALESCE(s.is_done, 0) = 0 AND t.due_date IS NOT NULL AND t.due_date >= ? AND t.due_date <= ?
       AND NOT EXISTS (SELECT 1 FROM automation_runs ar WHERE ar.automation_id = ? AND ar.task_id = t.id AND ar.due_date = t.due_date)`,
    ).bind(r.board_id, today, addDays(today, r.trigger_value ?? 0), r.id).all<{ id: number; due_date: string }>()).results;
    for (const t of tasks) {
      await env.DB.prepare('INSERT OR IGNORE INTO automation_runs (automation_id, task_id, due_date) VALUES (?,?,?)').bind(r.id, t.id, t.due_date).run();
      if (await applyAction(env, r, t.id, today, null)) fired++;
    }
  }
  return fired;
}

async function applyAction(env: Env, r: Automation, taskId: number, today: string, actor: string | null): Promise<boolean> {
  const t = await env.DB.prepare(
    'SELECT t.*, b.name AS board_name, s.label AS status_label FROM tasks t JOIN boards b ON b.id = t.board_id LEFT JOIN statuses s ON s.id = t.status_id WHERE t.id = ?',
  ).bind(taskId).first<Task & { board_name: string; status_label: string | null }>();
  if (!t) return false;
  const log = (detail: unknown) => env.DB.prepare('INSERT INTO audit_log (actor_email, action, entity, entity_id, detail) VALUES (?,?,?,?,?)')
    .bind(AUTOMATION_ACTOR, 'automation', 'task', taskId, JSON.stringify({ rule: r.id, ...(detail as object) }));

  if (r.action_type === 'email_owner') {
    if (!t.owner_email) return false;
    if (actor && actor.toLowerCase() === t.owner_email.toLowerCase()) return false; // don't email people about their own changes
    const why = r.trigger_type === 'task_assigned' ? 'has been assigned to you'
      : r.trigger_type === 'status_changed' ? `is now "${t.status_label ?? ''}"`
      : `is due ${t.due_date === today ? 'today' : 'on ' + fmtDate(t.due_date)}`;
    const subject = `${APP_NAME}: "${t.name.slice(0, 80)}" ${why}`;
    const html = layout(`"${t.name}" ${why}.`,
      `<p>Board: ${esc(t.board_name)}<br>Status: ${esc(t.status_label ?? '—')}<br>Due: ${fmtDate(t.due_date)}</p>` +
      `<p><a href="${esc(taskUrl(env, t.board_id, t.id))}">Open the task</a></p>`);
    await deliver(env, { kind: 'automation', to: t.owner_email, subject, html });
    await log({ email: t.owner_email }).run();
    return true;
  }
  if (r.action_type === 'set_status') {
    if (t.status_id === r.action_value) return false;
    const done = !!(await env.DB.prepare('SELECT is_done FROM statuses WHERE id = ?').bind(r.action_value).first<{ is_done: number }>())?.is_done;
    await env.DB.batch([
      env.DB.prepare(`UPDATE tasks SET status_id = ?, completed_at = ${done ? "COALESCE(completed_at, datetime('now'))" : 'NULL'}, updated_by = ?, updated_at = datetime('now') WHERE id = ?`)
        .bind(r.action_value, AUTOMATION_ACTOR, taskId),
      log({ status_id: r.action_value }),
    ]);
    return true;
  }
  // set_date
  const value = addDays(today, r.action_value ?? 0);
  const start = r.action_field === 'start_date' ? value : t.start_date;
  const due = r.action_field === 'due_date' ? value : t.due_date;
  if ((start && due && start > due) || t[r.action_field!] === value) return false; // would break start <= due, or no change
  await env.DB.batch([
    env.DB.prepare(`UPDATE tasks SET ${r.action_field} = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?`).bind(value, AUTOMATION_ACTOR, taskId),
    log({ [r.action_field!]: value }),
  ]);
  return true;
}
