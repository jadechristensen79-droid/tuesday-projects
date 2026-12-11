import { useEffect, useState } from 'react';
import type { ActionType, Automation, Status, TriggerType } from '../../shared/types';
import { api } from '../api';

interface Props { boardId: number; statuses: Status[]; onError: (m: string) => void; onChanged?: () => void }

export function describe(a: Automation, statuses: Status[]) {
  const st = (id: number | null) => `"${statuses.find((s) => s.id === id)?.label ?? '?'}"`;
  const when = a.trigger_type === 'status_changed' ? `When status changes to ${st(a.trigger_value)}`
    : a.trigger_type === 'task_assigned' ? 'When a task is assigned'
    : a.trigger_value === 0 ? 'When a task is due today' : `When a task is due within ${a.trigger_value} day${a.trigger_value === 1 ? '' : 's'}`;
  const then = a.action_type === 'email_owner' ? 'email the owner'
    : a.action_type === 'set_status' ? `change status to ${st(a.action_value)}`
    : `set ${a.action_field === 'start_date' ? 'start' : 'due'} date to ${a.action_value === 0 ? 'today' : `today + ${a.action_value} day${a.action_value === 1 ? '' : 's'}`}`;
  return `${when}, ${then}`;
}

export default function Automations({ boardId, statuses, onError }: Props) {
  const [rules, setRules] = useState<Automation[] | null>(null);
  const [trigger, setTrigger] = useState<TriggerType>('status_changed');
  const [triggerStatus, setTriggerStatus] = useState(statuses.find((s) => s.is_done)?.id ?? statuses[0]?.id);
  const [days, setDays] = useState(1);
  const [action, setAction] = useState<ActionType>('email_owner');
  const [actionStatus, setActionStatus] = useState(statuses[0]?.id);
  const [field, setField] = useState<'start_date' | 'due_date'>('due_date');
  const [offset, setOffset] = useState(0);

  useEffect(() => { api.automations(boardId).then(setRules).catch((e) => onError(e.message)); }, [boardId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function add(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = await api.createAutomation(boardId, {
        trigger_type: trigger, trigger_value: trigger === 'status_changed' ? triggerStatus : trigger === 'due_approaching' ? days : null,
        action_type: action, action_value: action === 'set_status' ? actionStatus : action === 'set_date' ? offset : null,
        action_field: action === 'set_date' ? field : null,
      });
      setRules((rs) => [...(rs ?? []), r]);
    } catch (err) { onError((err as Error).message); }
  }
  async function toggle(r: Automation) {
    try { const u = await api.toggleAutomation(r.id, !r.enabled); setRules((rs) => rs!.map((x) => (x.id === r.id ? u : x))); }
    catch (err) { onError((err as Error).message); }
  }
  async function remove(r: Automation) {
    if (!confirm('Delete this automation?')) return;
    try { await api.deleteAutomation(r.id); setRules((rs) => rs!.filter((x) => x.id !== r.id)); }
    catch (err) { onError((err as Error).message); }
  }
  const statusOptions = statuses.map((s) => <option key={s.id} value={s.id}>{s.label}</option>);

  return (
    <div className="automations">
      <form className="rule-builder" onSubmit={add}>
        <span className="rb-word">When</span>
        <select value={trigger} onChange={(e) => setTrigger(e.target.value as TriggerType)} aria-label="Trigger">
          <option value="status_changed">status changes to</option>
          <option value="task_assigned">a task is assigned</option>
          <option value="due_approaching">due date is within</option>
        </select>
        {trigger === 'status_changed' && <select value={triggerStatus} onChange={(e) => setTriggerStatus(Number(e.target.value))} aria-label="Trigger status">{statusOptions}</select>}
        {trigger === 'due_approaching' && <><input type="number" min={0} max={365} value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Days before due" /><span>days</span></>}
        <span className="rb-word">then</span>
        <select value={action} onChange={(e) => setAction(e.target.value as ActionType)} aria-label="Action">
          <option value="email_owner">email the owner</option>
          <option value="set_status">change status to</option>
          <option value="set_date">set a date</option>
        </select>
        {action === 'set_status' && <select value={actionStatus} onChange={(e) => setActionStatus(Number(e.target.value))} aria-label="Action status">{statusOptions}</select>}
        {action === 'set_date' && <>
          <select value={field} onChange={(e) => setField(e.target.value as 'start_date' | 'due_date')} aria-label="Date field"><option value="due_date">due date</option><option value="start_date">start date</option></select>
          <span>to today +</span><input type="number" min={0} max={365} value={offset} onChange={(e) => setOffset(Number(e.target.value))} aria-label="Days from today" /><span>days</span>
        </>}
        <button className="btn">Add automation</button>
      </form>
      <p className="muted small">Rules run when someone edits a task; due-date rules run each weekday at 7:30am Brisbane time. Changes made by a rule never trigger other rules, and people aren't emailed about their own changes.</p>
      {rules === null ? <div className="empty">Loading…</div> : !rules.length ? <div className="empty">No automations yet.</div> : (
        <ul className="rules">
          {rules.map((r) => (
            <li key={r.id} className={r.enabled ? '' : 'off'}>
              <label className="switch"><input type="checkbox" checked={!!r.enabled} onChange={() => toggle(r)} aria-label="Enabled" /> {r.enabled ? 'On' : 'Off'}</label>
              <span className="rule-text">{describe(r, statuses)}</span>
              <button className="icon-btn" aria-label="Delete automation" onClick={() => remove(r)}>🗑</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
