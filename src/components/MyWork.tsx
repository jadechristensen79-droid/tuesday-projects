import { useEffect, useState } from 'react';
import type { MyWork as MyWorkData, Task, User } from '../../shared/types';
import { api } from '../api';
import { fmtDate, todayBrisbane } from '../dates';
import { DateCell, StatusCell } from './cells';

interface Props { me: User; onError: (m: string) => void; onOpenTask: (boardId: number, taskId: number) => void }

const DAY = 86_400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);

export default function MyWork({ me, onError, onOpenTask }: Props) {
  const [data, setData] = useState<MyWorkData | null>(null);
  const [showDone, setShowDone] = useState(false);
  useEffect(() => { api.myWork().then(setData).catch((e) => onError(e.message)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data) return <div className="empty">Loading…</div>;
  const today = todayBrisbane();
  const dow = new Date(today + 'T00:00:00Z').getUTCDay();
  const endOfWeek = addDays(today, (7 - dow) % 7); // through Sunday
  const endOfNextWeek = addDays(endOfWeek, 7);
  const statusById = new Map(data.statuses.map((s) => [s.id, s]));
  const boardName = new Map(data.boards.map((b) => [b.id, b.name]));
  const isDone = (t: Task) => !!statusById.get(t.status_id ?? -1)?.is_done;

  const buckets: [string, (t: Task) => boolean][] = [
    ['Overdue', (t) => !!t.due_date && t.due_date < today],
    ['Today', (t) => t.due_date === today],
    ['This week', (t) => !!t.due_date && t.due_date > today && t.due_date <= endOfWeek],
    ['Next week', (t) => !!t.due_date && t.due_date > endOfWeek && t.due_date <= endOfNextWeek],
    ['Later', (t) => !!t.due_date && t.due_date > endOfNextWeek],
    ['No due date', (t) => !t.due_date],
  ];
  // Open tasks fall into exactly one date bucket; done tasks get their own bucket.
  const open = data.tasks.filter((t) => !isDone(t));
  const done = data.tasks.filter(isDone);
  const sections: [string, Task[]][] = [
    ...buckets.map(([label, test]) => [label, open.filter(test)] as [string, Task[]]),
    ...(showDone ? [['Done', done] as [string, Task[]]] : []),
  ];
  const shown = showDone ? data.tasks : open;

  async function patch(t: Task, changes: Partial<Task>) {
    setData((d) => d && { ...d, tasks: d.tasks.map((x) => (x.id === t.id ? { ...x, ...changes } : x)) });
    try { const r = await api.updateTask(t.id, changes); setData((d) => d && { ...d, tasks: d.tasks.map((x) => (x.id === t.id ? r : x)) }); }
    catch (e) { onError((e as Error).message); api.myWork().then(setData); }
  }

  return (
    <div className="board mywork">
      <header className="board-head">
        <span className="board-title">My Work</span>
        <span className="board-desc">Tasks assigned to {me.name} across all boards. Today is {fmtDate(today)}.</span>
        <label className="small"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show done</label>
      </header>
      {!shown.length && <div className="empty">Nothing assigned to you{showDone ? '' : ' that is still open'}.</div>}
      {sections.map(([label, rows]) => {
        if (!rows.length) return null;
        return (
          <section key={label} className="group" style={{ ['--gc' as string]: label === 'Overdue' ? '#d83a52' : label === 'Done' ? '#00c875' : '#3d5afe' }}>
            <div className="group-head"><span className="group-name">{label}</span><span className="muted small">{rows.length}</span></div>
            <table className="grid tasks mw">
              <thead><tr><th className="c-name">Task</th><th className="c-board">Board</th><th>Status</th><th>Due</th></tr></thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id}>
                    <td className="c-name"><button className="task-link" onClick={() => onOpenTask(t.board_id, t.id)}>{t.name}</button></td>
                    <td className="c-board muted">{boardName.get(t.board_id)}</td>
                    <td className="c-pill c-status"><StatusCell statuses={data.statuses.filter((s) => s.board_id === t.board_id)} value={t.status_id} onChange={(status_id) => patch(t, { status_id })} /></td>
                    <td className="c-due" data-label="Due"><DateCell value={t.due_date} min={t.start_date} overdue={!isDone(t) && !!t.due_date && t.due_date < today} onChange={(due_date) => patch(t, { due_date })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        );
      })}
    </div>
  );
}
