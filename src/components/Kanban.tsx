import { useState } from 'react';
import type { Group, Status, Task, User } from '../../shared/types';
import { fmtDate, todayBrisbane } from '../dates';
import { avatarColour, initials } from './cells';

interface Props {
  tasks: Task[]; groups: Group[]; statuses: Status[]; users: User[];
  onMove: (taskId: number, statusId: number) => void; onOpen: (taskId: number) => void; selected: number | null;
}

export default function Kanban({ tasks, groups, statuses, users, onMove, onOpen, selected }: Props) {
  const [dragId, setDragId] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const today = todayBrisbane();
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const groupRank = new Map(groups.map((g, i) => [g.id, i]));
  const user = (e: string | null) => users.find((u) => u.email.toLowerCase() === e?.toLowerCase());
  const ordered = [...tasks].sort((a, b) => (groupRank.get(a.group_id)! - groupRank.get(b.group_id)!) || a.sort_order - b.sort_order);
  const firstStatus = statuses[0]?.id;

  return (
    <div className="kanban">
      {statuses.map((s) => {
        const cards = ordered.filter((t) => (t.status_id ?? firstStatus) === s.id);
        return (
          <section key={s.id} className={'kcol' + (over === s.id ? ' over' : '')}
            onDragOver={(e) => { if (dragId !== null) { e.preventDefault(); setOver(s.id); } }}
            onDragLeave={() => setOver((o) => (o === s.id ? null : o))}
            onDrop={() => { if (dragId !== null) { const t = tasks.find((x) => x.id === dragId); if (t && t.status_id !== s.id) onMove(dragId, s.id); } setDragId(null); setOver(null); }}>
            <header className="khead" style={{ background: s.colour }}>{s.label}<span>{cards.length}</span></header>
            <div className="kcards">
              {cards.map((t) => {
                const u = user(t.owner_email); const g = groupById.get(t.group_id);
                const overdue = !s.is_done && !!t.due_date && t.due_date < today;
                return (
                  <article key={t.id} className={'kcard' + (selected === t.id ? ' selected' : '') + (dragId === t.id ? ' dragging' : '')}
                    draggable onDragStart={() => setDragId(t.id)} onDragEnd={() => { setDragId(null); setOver(null); }}
                    onClick={() => onOpen(t.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpen(t.id)}
                    style={{ borderLeftColor: g?.colour }}>
                    <div className="kname">{t.name}</div>
                    {t.notes.trim() && <div className="knotes" title={t.notes}>{t.notes.trim()}</div>}
                    <div className="kmeta">
                      <span className="muted small">{g?.name}</span>
                      {t.priority && <span className={'kprio p-' + t.priority.toLowerCase()}>{t.priority}</span>}
                    </div>
                    <div className="kmeta">
                      <span className={'small' + (overdue ? ' overdue-text' : ' muted')}>{t.due_date ? 'Due ' + fmtDate(t.due_date) : 'No due date'}</span>
                      <span className="avatar sm" title={u?.name ?? 'Unassigned'} style={{ background: u ? avatarColour(u.email) : '#d0d4e4' }}>{u ? initials(u.name) : '?'}</span>
                    </div>
                  </article>
                );
              })}
              {!cards.length && <div className="kempty muted small">Drop tasks here</div>}
            </div>
          </section>
        );
      })}
    </div>
  );
}
