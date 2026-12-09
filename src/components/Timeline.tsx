import { useEffect, useMemo, useRef, useState } from 'react';
import type { Group, Status, Task } from '../../shared/types';
import { fmtDate, todayBrisbane } from '../dates';

interface Props {
  tasks: Task[]; groups: Group[]; statuses: Status[];
  onDates: (taskId: number, start: string, due: string) => void; onOpen: (taskId: number) => void; selected: number | null;
}

const DAY = 86_400_000;
const toDay = (iso: string) => Date.parse(iso + 'T00:00:00Z') / DAY;
const toIso = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
const WEEKDAY = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

type DragMode = 'move' | 'start' | 'end';
interface DragState { id: number; mode: DragMode; x0: number; s0: number; e0: number; delta: number }

export default function Timeline({ tasks, groups, statuses, onDates, onOpen, selected }: Props) {
  const [zoom, setZoom] = useState<'day' | 'week'>('day');
  const W = zoom === 'day' ? 32 : 12;
  const [drag, setDrag] = useState<DragState | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const today = toDay(todayBrisbane());
  const statusById = new Map(statuses.map((s) => [s.id, s]));

  const span = (t: Task): [number, number] | null => {
    const s = t.start_date ? toDay(t.start_date) : t.due_date ? toDay(t.due_date) : null;
    const e = t.due_date ? toDay(t.due_date) : s;
    return s === null || e === null ? null : [s, e];
  };

  const [from, to] = useMemo(() => {
    let lo = today - 7, hi = today + 28;
    for (const t of tasks) { const sp = span(t); if (sp) { lo = Math.min(lo, sp[0] - 3); hi = Math.max(hi, sp[1] + 7); } }
    const startDow = new Date(lo * DAY).getUTCDay(); lo -= (startDow + 6) % 7; // start on a Monday
    return [lo, hi];
  }, [tasks, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const days = Array.from({ length: to - from + 1 }, (_, i) => from + i);

  useEffect(() => { // scroll today into view on first render / zoom change
    if (scroller.current) scroller.current.scrollLeft = Math.max(0, (today - from - 3) * W);
  }, [zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  const dragRef = useRef<DragState | null>(null);
  const update = (d: DragState | null) => { dragRef.current = d; setDrag(d); };
  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => { const d = dragRef.current; if (d) update({ ...d, delta: Math.round((e.clientX - d.x0) / W) }); };
    const up = () => {
      const d = dragRef.current; update(null);
      if (!d || d.delta === 0) return;
      let s = d.s0, e = d.e0;
      if (d.mode === 'move') { s += d.delta; e += d.delta; }
      if (d.mode === 'start') s = Math.min(d.s0 + d.delta, e);
      if (d.mode === 'end') e = Math.max(d.e0 + d.delta, s);
      onDates(d.id, toIso(s), toIso(e));
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, [drag?.id, W]); // eslint-disable-line react-hooks/exhaustive-deps

  const begin = (e: React.PointerEvent, t: Task, mode: DragMode, sp: [number, number]) => {
    e.stopPropagation(); e.preventDefault();
    update({ id: t.id, mode, x0: e.clientX, s0: sp[0], e0: sp[1], delta: 0 });
  };
  const live = (t: Task, sp: [number, number]): [number, number] => {
    if (!drag || drag.id !== t.id) return sp;
    if (drag.mode === 'move') return [sp[0] + drag.delta, sp[1] + drag.delta];
    if (drag.mode === 'start') return [Math.min(sp[0] + drag.delta, sp[1]), sp[1]];
    return [sp[0], Math.max(sp[1] + drag.delta, sp[0])];
  };

  const width = days.length * W;
  return (
    <div className="timeline">
      <div className="tl-tools">
        <span className="muted small">Drag a bar to move it; drag its ends to change start or due date. Tasks with no dates are listed under each group.</span>
        <span className="tl-zoom">
          <button className={zoom === 'day' ? 'on' : ''} onClick={() => setZoom('day')}>Days</button>
          <button className={zoom === 'week' ? 'on' : ''} onClick={() => setZoom('week')}>Weeks</button>
        </span>
      </div>
      <div className="tl-body">
        <div className="tl-names">
          <div className="tl-hcell" />
          {groups.map((g) => {
            const gts = tasks.filter((t) => t.group_id === g.id);
            if (!gts.length) return null;
            return [
              <div key={'g' + g.id} className="tl-group" style={{ color: g.colour }}>{g.name}</div>,
              ...gts.map((t) => (
                <div key={t.id} className={'tl-name' + (selected === t.id ? ' selected' : '')} onClick={() => onOpen(t.id)} title={t.name}>
                  {t.name}{!span(t) && <span className="muted small"> · no dates</span>}
                </div>
              )),
            ];
          })}
        </div>
        <div className="tl-scroll" ref={scroller}>
          <div style={{ width, position: 'relative' }}>
            <div className="tl-header">
              {days.map((d) => {
                const dt = new Date(d * DAY); const dow = dt.getUTCDay();
                const label = zoom === 'day'
                  ? <><b>{dt.getUTCDate()}</b><span>{WEEKDAY[dow]}</span></>
                  : dow === 1 ? <b>{dt.getUTCDate()} {MONTHS[dt.getUTCMonth()]}</b> : null;
                return <div key={d} className={'tl-day' + (dow === 0 || dow === 6 ? ' wknd' : '') + (d === today ? ' today' : '')} style={{ width: W }}>
                  {zoom === 'day' && dt.getUTCDate() === 1 && <i>{MONTHS[dt.getUTCMonth()]}</i>}{label}
                </div>;
              })}
            </div>
            <div className="tl-grid" style={{ backgroundSize: `${W}px 100%`, backgroundPositionX: 0 }}>
              <div className="tl-today" style={{ left: (today - from) * W + W / 2 }} />
              {groups.map((g) => {
                const gts = tasks.filter((t) => t.group_id === g.id);
                if (!gts.length) return null;
                return [
                  <div key={'g' + g.id} className="tl-grow" />,
                  ...gts.map((t) => {
                    const base = span(t);
                    const sp = base && live(t, base);
                    const st = statusById.get(t.status_id ?? -1);
                    return (
                      <div key={t.id} className="tl-row">
                        {sp && (
                          <div className={'tl-bar' + (drag?.id === t.id ? ' dragging' : '')}
                            style={{ left: (sp[0] - from) * W + 2, width: (sp[1] - sp[0] + 1) * W - 4, background: st?.colour ?? g.colour }}
                            title={`${t.name}: ${fmtDate(toIso(sp[0]))} – ${fmtDate(toIso(sp[1]))}`}
                            onPointerDown={(e) => begin(e, t, 'move', base!)}
                            onDoubleClick={() => onOpen(t.id)}>
                            <span className="tl-handle l" onPointerDown={(e) => begin(e, t, 'start', base!)} />
                            <span className="tl-label">{t.name}</span>
                            <span className="tl-handle r" onPointerDown={(e) => begin(e, t, 'end', base!)} />
                          </div>
                        )}
                      </div>
                    );
                  }),
                ];
              })}
            </div>
          </div>
        </div>
      </div>
      {!tasks.length && <div className="empty">No tasks to show.</div>}
    </div>
  );
}
