import { useEffect, useMemo, useState } from 'react';
import type { ChartConfiguration } from 'chart.js';
import type { Board, Dashboard as Data, User } from '../../shared/types';
import { api } from '../api';
import { fmtDate } from '../dates';
import ChartCanvas, { valueLabels } from './ChartCanvas';

interface Props { boards: Pick<Board, 'id' | 'name'>[]; users: User[]; boardId?: number; onError: (m: string) => void }

const GRID = '#eceef5';
const SERIES = '#257de0';
const axis = { grid: { color: GRID }, border: { display: false }, ticks: { precision: 0 } };
const noGrid = { grid: { display: false }, border: { display: false } };
const ddmm = (iso: string) => iso.slice(8, 10) + '/' + iso.slice(5, 7);

export default function Dashboard({ boards, users, boardId, onError }: Props) {
  const [board, setBoard] = useState<number | null>(boardId ?? null);
  const [owner, setOwner] = useState('');
  const [d, setD] = useState<Data | null>(null);
  useEffect(() => { setD(null); api.dashboard(board, owner).then(setD).catch((e) => onError(e.message)); }, [board, owner]); // eslint-disable-line react-hooks/exhaustive-deps

  const charts = useMemo(() => {
    if (!d) return null;
    const status: ChartConfiguration<'bar'> = {
      type: 'bar', plugins: [valueLabels],
      data: { labels: d.byStatus.map((s) => s.label), datasets: [{ label: 'Tasks', data: d.byStatus.map((s) => s.count), backgroundColor: d.byStatus.map((s) => s.colour), borderRadius: 4, borderSkipped: 'start', barThickness: 22 }] },
      options: { indexAxis: 'y', maintainAspectRatio: false, layout: { padding: { right: 28 } }, plugins: { legend: { display: false } }, scales: { x: { ...axis, beginAtZero: true, suggestedMax: 4 }, y: noGrid } },
    };
    const openLabels = d.byStatus.filter((s) => !s.done);
    const owners = d.byOwner;
    const byOwner: ChartConfiguration<'bar'> = {
      type: 'bar',
      data: {
        labels: owners.map((o) => o.name),
        datasets: openLabels.map((s) => ({
          label: s.label, data: owners.map((o) => o.byStatus[s.label] || null), backgroundColor: s.colour,
          borderColor: '#ffffff', borderWidth: { right: 2 }, borderSkipped: false, borderRadius: 4, barThickness: 22,
        })),
      },
      options: {
        indexAxis: 'y', maintainAspectRatio: false,
        plugins: { legend: { position: 'top', align: 'start', labels: { boxWidth: 12, boxHeight: 12, color: '#323338' } }, tooltip: { mode: 'index', intersect: false } },
        scales: { x: { ...axis, stacked: true, beginAtZero: true, suggestedMax: 4 }, y: { ...noGrid, stacked: true } },
      },
    };
    const weekly: ChartConfiguration<'bar'> = {
      type: 'bar', plugins: [valueLabels],
      data: { labels: d.completedPerWeek.map((w) => ddmm(w.weekStart)), datasets: [{ label: 'Completed', data: d.completedPerWeek.map((w) => w.count || null), backgroundColor: SERIES, borderRadius: 4, borderSkipped: 'start', barThickness: 22 }] },
      options: {
        maintainAspectRatio: false, layout: { padding: { top: 20 } },
        plugins: { legend: { display: false }, tooltip: { callbacks: { title: (items) => 'Week starting ' + fmtDate(d.completedPerWeek[items[0].dataIndex].weekStart) } } },
        scales: { y: { ...axis, beginAtZero: true, suggestedMax: 4 }, x: { ...noGrid, title: { display: true, text: 'Week starting (Monday)' } } },
      },
    };
    return { status, byOwner, weekly };
  }, [d]);

  return (
    <div className="dashboard">
      <div className="toolbar">
        {boardId === undefined && (
          <select value={board ?? ''} onChange={(e) => setBoard(e.target.value ? Number(e.target.value) : null)} aria-label="Filter by board">
            <option value="">All boards</option>
            {boards.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        )}
        <select value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Filter by owner">
          <option value="">All owners</option><option value="-">Unassigned</option>
          {users.map((u) => <option key={u.email} value={u.email}>{u.name}</option>)}
        </select>
        {d && <span className="muted small">Week of {fmtDate(d.weekStart)} to {fmtDate(d.weekEnd)} · Brisbane time</span>}
      </div>
      {!d || !charts ? <div className="empty">Loading…</div> : (
        <>
          <div className="tiles">
            <Tile label="Open tasks" value={d.totals.open} sub={`${d.totals.total} in total`} />
            <Tile label="Overdue" value={d.totals.overdue} tone={d.totals.overdue ? 'critical' : undefined} sub="open, past due date" />
            <Tile label="Due this week" value={d.totals.dueThisWeek} sub={`to ${fmtDate(d.weekEnd)}`} />
            <Tile label="Completed this week" value={d.totals.completedThisWeek} sub={`since ${fmtDate(d.weekStart)}`} />
          </div>
          <div className="cards">
            <Card title="Tasks by status" table={[['Status', 'Tasks'], ...d.byStatus.map((s) => [s.label, s.count])]}>
              <ChartCanvas config={charts.status} height={40 + d.byStatus.length * 34} label="Bar chart of tasks by status" />
            </Card>
            <Card title="Completed per week" table={[['Week starting', 'Completed'], ...d.completedPerWeek.map((w) => [fmtDate(w.weekStart), w.count])]}>
              <ChartCanvas config={charts.weekly} height={240} label="Column chart of tasks completed per week, last 8 weeks" />
            </Card>
            <Card wide title="Open tasks by owner"
              table={[['Owner', ...d.byStatus.filter((s) => !s.done).map((s) => s.label), 'Open', 'Overdue'],
                ...d.byOwner.map((o) => [o.name, ...d.byStatus.filter((s) => !s.done).map((s) => o.byStatus[s.label] ?? 0), o.open, o.overdue])]}>
              {d.byOwner.length
                ? <ChartCanvas config={charts.byOwner} height={70 + d.byOwner.length * 34} label="Stacked bar chart of open tasks by owner and status" />
                : <div className="empty">No open tasks.</div>}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function Tile({ label, value, sub, tone }: { label: string; value: number; sub: string; tone?: 'critical' }) {
  return (
    <div className={'tile' + (tone ? ' ' + tone : '')}>
      <div className="tile-label">{tone === 'critical' && <span aria-hidden>⚠ </span>}{label}</div>
      <div className="tile-value">{value}</div>
      <div className="tile-sub">{sub}</div>
    </div>
  );
}

function Card({ title, table, wide, children }: { title: string; table: (string | number)[][]; wide?: boolean; children: React.ReactNode }) {
  return (
    <section className={'card' + (wide ? ' wide' : '')}>
      <h3>{title}</h3>
      {children}
      <details className="data-table">
        <summary>Show data</summary>
        <table>
          <thead><tr>{table[0].map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{table.slice(1).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
        </table>
      </details>
    </section>
  );
}
