// Email delivery, the notification log, and the scheduled daily / weekly jobs.
import type { Env } from './api';
import { runDueAutomations } from './automations';

export interface OutgoingEmail { to: string; subject: string; html: string; kind: 'daily' | 'weekly' | 'automation' | 'test' }
/** Sends one email. Supplied by the runtime entry point (Worker send_email binding or service binding). */
export type Mailer = (msg: { from: string; fromName: string; to: string; subject: string; raw: string }) => Promise<void>;

export const APP_NAME = 'Tuesday Projects';
const DAY_MS = 86_400_000;
export const brisbaneToday = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Brisbane' }).format(now);
export const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10);
export const weekday = (iso: string) => new Date(iso + 'T00:00:00Z').getUTCDay(); // 0 Sun … 6 Sat
export const fmtDate = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '—');
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// ---- MIME (single-part HTML), no dependency ----
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
export function buildMime(from: string, fromName: string, to: string, subject: string, html: string): string {
  const domain = from.split('@')[1] ?? 'localhost';
  const body = b64(html).replace(/.{1,76}/g, '$&\r\n');
  return [
    `From: ${header(fromName)} <${from}>`, `To: <${to}>`, `Subject: ${header(subject)}`,
    `Date: ${new Date().toUTCString()}`, `Message-ID: <${crypto.randomUUID()}@${domain}>`,
    'MIME-Version: 1.0', 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '', body,
  ].join('\r\n');
}

/** Sends (live mode) or records without sending (stub mode, the default). Every attempt is logged. */
export async function deliver(env: Env, m: OutgoingEmail): Promise<'stubbed' | 'sent' | 'failed'> {
  let status: 'stubbed' | 'sent' | 'failed' = 'stubbed'; let error: string | null = null;
  if (env.EMAIL_MODE === 'live') {
    if (!env.mailer || !env.EMAIL_FROM) { status = 'failed'; error = 'Email is not configured (EMAIL_FROM or sender binding missing)'; }
    else {
      try {
        await env.mailer({ from: env.EMAIL_FROM, fromName: APP_NAME, to: m.to, subject: m.subject, raw: buildMime(env.EMAIL_FROM, APP_NAME, m.to, m.subject, m.html) });
        status = 'sent';
      } catch (e) { status = 'failed'; error = (e as Error).message.slice(0, 500); }
    }
  }
  await env.DB.prepare('INSERT INTO notification_log (kind, to_email, subject, body_html, status, error) VALUES (?,?,?,?,?,?)')
    .bind(m.kind, m.to, m.subject, m.html, status, error).run();
  return status;
}

// ---- email templates: plain and short ----
export const taskUrl = (env: Env, boardId: number, taskId: number) => `${(env.APP_URL ?? '').replace(/\/$/, '')}/#board/${boardId}/task/${taskId}`;
export const layout = (title: string, inner: string) =>
  `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#323338;max-width:640px">` +
  `<p style="font-size:16px;font-weight:600;margin:0 0 12px">${esc(title)}</p>${inner}` +
  `<p style="color:#676879;font-size:12px;margin-top:20px">${APP_NAME}. You can turn reminder emails off in the app.</p></div>`;

export interface TaskRow { id: number; board_id: number; name: string; due_date: string | null; owner_email: string | null; board_name: string; status_label: string | null }
const TD = 'style="padding:4px 8px;border-bottom:1px solid #e3e5ec;text-align:left"';
export function taskTable(env: Env, rows: TaskRow[], today: string): string {
  return `<table style="border-collapse:collapse;font-size:13px"><tr><th ${TD}>Task</th><th ${TD}>Board</th><th ${TD}>Status</th><th ${TD}>Due</th></tr>` +
    rows.map((t) => `<tr><td ${TD}><a href="${esc(taskUrl(env, t.board_id, t.id))}">${esc(t.name)}</a></td><td ${TD}>${esc(t.board_name)}</td>` +
      `<td ${TD}>${esc(t.status_label ?? '')}</td><td ${TD}${t.due_date && t.due_date < today ? ' style="color:#d83a52;font-weight:600"' : ''}>${fmtDate(t.due_date)}${t.due_date && t.due_date < today ? ' (overdue)' : ''}</td></tr>`).join('') +
    '</table>';
}

const OPEN_TASKS_SQL = `
  SELECT t.id, t.board_id, t.name, t.due_date, t.owner_email, b.name AS board_name, s.label AS status_label
  FROM tasks t JOIN boards b ON b.id = t.board_id LEFT JOIN statuses s ON s.id = t.status_id
  WHERE COALESCE(s.is_done, 0) = 0`;

/** Next working day after `iso` (Friday -> Monday). */
export const nextWorkingDay = (iso: string) => { let d = addDays(iso, 1); while (weekday(d) === 0 || weekday(d) === 6) d = addDays(d, 1); return d; };

export async function sendDailyReminders(env: Env, today: string): Promise<number> {
  const until = nextWorkingDay(today);
  const users = (await env.DB.prepare('SELECT email, name FROM users WHERE reminders_enabled = 1').all<{ email: string; name: string }>()).results;
  let sent = 0;
  for (const u of users) {
    const rows = (await env.DB.prepare(`${OPEN_TASKS_SQL} AND lower(t.owner_email) = lower(?) AND t.due_date IS NOT NULL AND t.due_date <= ? ORDER BY t.due_date, t.id`)
      .bind(u.email, until).all<TaskRow>()).results;
    if (!rows.length) continue; // nothing to report: no email
    const overdue = rows.filter((r) => r.due_date! < today).length;
    const parts = [overdue && `${overdue} overdue`, rows.length - overdue && `${rows.length - overdue} due by ${fmtDate(until)}`].filter(Boolean);
    const subject = `${APP_NAME}: ${parts.join(', ')}`;
    await deliver(env, { kind: 'daily', to: u.email, subject, html: layout(`Hi ${u.name}, here are your overdue and upcoming tasks.`, taskTable(env, rows, today)) });
    sent++;
  }
  return sent;
}

export async function sendWeeklySummary(env: Env, today: string): Promise<number> {
  const rows = (await env.DB.prepare(`${OPEN_TASKS_SQL} ORDER BY t.owner_email IS NULL, t.owner_email, t.due_date IS NULL, t.due_date`).all<TaskRow>()).results;
  const users = (await env.DB.prepare('SELECT email, name, reminders_enabled FROM users ORDER BY name').all<{ email: string; name: string; reminders_enabled: number }>()).results;
  const nameOf = (e: string | null) => users.find((u) => u.email.toLowerCase() === e?.toLowerCase())?.name ?? 'Unassigned';
  const owners = [...new Set(rows.map((r) => r.owner_email?.toLowerCase() ?? null))];
  const sections = owners.map((o) => {
    const mine = rows.filter((r) => (r.owner_email?.toLowerCase() ?? null) === o);
    const overdue = mine.filter((r) => r.due_date && r.due_date < today).length;
    return `<p style="margin:16px 0 6px;font-weight:600">${esc(nameOf(o))}: ${mine.length} open${overdue ? `, <span style="color:#d83a52">${overdue} overdue</span>` : ''}</p>${taskTable(env, mine, today)}`;
  }).join('');
  const html = layout(`Weekly summary for the week of ${fmtDate(today)}`, rows.length ? sections : '<p>No open tasks.</p>');
  let sent = 0;
  for (const u of users.filter((x) => x.reminders_enabled)) {
    await deliver(env, { kind: 'weekly', to: u.email, subject: `${APP_NAME}: weekly summary, ${rows.length} open tasks`, html }); sent++;
  }
  return sent;
}

/** The 7:30am Brisbane weekday job. Monday also sends the weekly summary. */
export async function runDaily(env: Env, now = new Date()) {
  const today = brisbaneToday(now); const dow = weekday(today);
  const automations = await runDueAutomations(env, today);
  if (dow === 0 || dow === 6) return { today, daily: 0, weekly: 0, automations };
  const daily = await sendDailyReminders(env, today);
  const weekly = dow === 1 ? await sendWeeklySummary(env, today) : 0;
  return { today, daily, weekly, automations };
}
