'use client';

import { useEffect, useMemo, useState } from 'react';
import { Clock, Plus, UserCheck, UserX, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LineTabs, PageHeader, Panel, Pill, Ticket, ledgerRow, ledgerTd, ledgerTh } from '@/components/ledger';
import { cn } from '@/lib/utils';
import { useDemo } from './context';
import { DEMO_TODAY, NOW_MIN, attendanceFor, firstName, fmtTime, hoursWorked, isoAD } from './data';

type Punch = { key: string; name: string; time: number; kind: 'Check-in' | 'Check-out' | 'Break-out' | 'Break-in' };
type Tab = 'recent' | 'late' | 'early';

export function DashboardModule() {
  const { staff, holidays, weeklyOff, leaves, go, toast } = useDemo();
  const [tab, setTab] = useState<Tab>('recent');

  const rows = useMemo(
    () => staff.map((e) => attendanceFor(e, DEMO_TODAY, holidays, weeklyOff, leaves)),
    [staff, holidays, weeklyOff, leaves],
  );
  const present = rows.filter((r) => r.status === 'present' || r.status === 'late');
  const onLeave = rows.filter((r) => r.status === 'leave');
  const absent = rows.filter((r) => r.status === 'absent');
  const total = rows.length;
  const rate = total ? Math.round((present.length / total) * 100) : 0;

  // Today's punches so far, newest first, then a simulated device feed on top.
  const seed = useMemo<Punch[]>(() => {
    const out: Punch[] = [];
    for (const r of present) {
      out.push({ key: `${r.employee.id}-in`, name: r.employee.name, time: r.checkIn!, kind: 'Check-in' });
      if (r.breakOut !== undefined) out.push({ key: `${r.employee.id}-bo`, name: r.employee.name, time: r.breakOut, kind: 'Break-out' });
      if (r.breakIn !== undefined) out.push({ key: `${r.employee.id}-bi`, name: r.employee.name, time: r.breakIn, kind: 'Break-in' });
    }
    return out.sort((a, b) => b.time - a.time);
  }, [present]);

  const [live, setLive] = useState<Punch[]>([]);
  useEffect(() => {
    if (!present.length) return;
    let n = 0;
    const timer = setInterval(() => {
      const r = present[(n * 7) % present.length];
      n++;
      setLive((f) => [{ key: `live-${n}`, name: r.employee.name, time: NOW_MIN + n, kind: n % 3 === 0 ? 'Break-in' : 'Break-out' } as Punch, ...f].slice(0, 4));
    }, 3500);
    return () => clearInterval(timer);
  }, [present]);
  const feed = [...live, ...seed].slice(0, 7);

  const late = present.filter((r) => r.lateBy > 0).sort((a, b) => b.lateBy - a.lateBy);
  // Nobody has left yet today, so "early" uses yesterday's roll like the app's exceptions tab does after hours.
  const yesterday = new Date(DEMO_TODAY.getTime() - 86400000);
  const early = staff
    .map((e) => attendanceFor(e, yesterday, holidays, weeklyOff, leaves))
    .filter((r) => r.earlyBy > 0)
    .sort((a, b) => b.earlyBy - a.earlyBy);

  const top = [...present].sort((a, b) => hoursWorked(b) - hoursWorked(a)).slice(0, 8);
  const maxH = 6;

  const arc = 754;
  const presentArc = total ? (present.length / total) * arc : 0;
  const absentArc = total ? (absent.length / total) * arc : 0;
  const leaveArc = total ? (onLeave.length / total) * arc : 0;

  return (
    <>
      <PageHeader
        title="Overview"
        eyebrow={`Attendance ledger — ${isoAD(DEMO_TODAY)}`}
        actions={
          <>
            <Button variant="outline" className="h-9 rounded-[7px] border-line bg-card px-4" onClick={() => toast('Adding departments is turned off in the demo.')}>
              <Plus className="mr-1.5 h-4 w-4" /> Add Department
            </Button>
            <Button className="h-9 rounded-[7px] bg-ink px-4 text-card hover:bg-ink/90" onClick={() => go('staff')}>
              <Plus className="mr-1.5 h-4 w-4" /> Add Employee
            </Button>
          </>
        }
      />

      <div className="mb-9 grid grid-cols-1 gap-5 @xl:grid-cols-2 @4xl:grid-cols-4">
        <Ticket label="Total Workforce" value={total} meta="Enterprise-wide" foot="NO. 001 — HEADCOUNT"
          icon={<Users className="size-[15px]" />} iconBg="#EEF0F3" iconColor="var(--ink)" onClick={() => go('staff')} />
        <Ticket label="Present Today" value={present.length} meta={`${rate}% attendance rate`} foot="NO. 002 — CHECKED IN"
          icon={<UserCheck className="size-[15px]" />} iconBg="var(--present-soft)" iconColor="var(--present)" valueColor="text-present"
          onClick={() => go('attendance')} />
        <Ticket label="On Leave Today" value={onLeave.length} meta={onLeave.length ? onLeave.map((r) => firstName(r.employee.name)).join(', ') : 'Approved leaves'}
          foot="NO. 004 — ON LEAVE" icon={<Clock className="size-[15px]" />} iconBg="transparent" iconColor="#2563eb" valueColor="text-blue-600"
          onClick={() => go('leave')} />
        <Ticket label="Absent Today" value={absent.length} meta={absent.length ? absent.map((r) => firstName(r.employee.name)).join(', ') : 'Everyone is in'}
          foot="NO. 003 — FLAGGED" flag={absent.length > 0} stamp={absent.length ? 'Attend' : undefined}
          icon={<UserX className="size-[15px]" />} iconBg="var(--absent-soft)" iconColor="var(--absent)" valueColor="text-absent"
          onClick={() => go('attendance')} />
      </div>

      <div className="grid grid-cols-1 gap-5 @4xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Panel
          title="Attendance Exceptions"
          subtitle="Employees who arrived late or left early today"
          action={<span className="rounded-full border border-line px-3 py-1 font-mono text-[0.6875rem] text-muted">Today</span>}
        >
          <LineTabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'recent', label: 'Recent Activity', count: seed.length + live.length },
              { value: 'late', label: 'Late Arrivals', count: late.length },
              { value: 'early', label: 'Early Departures', count: early.length },
            ]}
          />
          <table className="mt-2 w-full border-separate border-spacing-0">
            <thead>
              <tr>
                <th className={ledgerTh}>Name</th>
                <th className={ledgerTh}>{tab === 'recent' ? 'Event' : tab === 'late' ? 'Late by' : 'Left early by'}</th>
                <th className={ledgerTh}>Time</th>
              </tr>
            </thead>
            <tbody>
              {tab === 'recent' &&
                feed.map((p) => (
                  <tr key={p.key} className={cn(ledgerRow, p.key.startsWith('live') && 'animate-in fade-in slide-in-from-top-1 duration-500')}>
                    <td className={ledgerTd}>{p.name}</td>
                    <td className={ledgerTd}>
                      <Pill tone={p.kind === 'Check-in' ? 'present' : p.kind === 'Check-out' ? 'absent' : 'ochre'}>{p.kind}</Pill>
                    </td>
                    <td className={cn(ledgerTd, 'font-mono text-muted')}>{fmtTime(p.time)}</td>
                  </tr>
                ))}
              {tab === 'late' &&
                late.map((r) => (
                  <tr key={r.employee.id} className={ledgerRow}>
                    <td className={ledgerTd}>{r.employee.name}</td>
                    <td className={ledgerTd}><Pill tone="ochre">{r.lateBy} min</Pill></td>
                    <td className={cn(ledgerTd, 'font-mono text-muted')}>{fmtTime(r.checkIn)}</td>
                  </tr>
                ))}
              {tab === 'early' &&
                early.map((r) => (
                  <tr key={r.employee.id} className={ledgerRow}>
                    <td className={ledgerTd}>{r.employee.name}</td>
                    <td className={ledgerTd}><Pill tone="absent">{r.earlyBy} min</Pill></td>
                    <td className={cn(ledgerTd, 'font-mono text-muted')}>{fmtTime(r.checkOut)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
          {((tab === 'late' && !late.length) || (tab === 'early' && !early.length)) && (
            <p className="py-8 text-center text-sm text-muted">Nobody in this list.</p>
          )}
        </Panel>

        <Panel title="Workforce Status" subtitle="Present vs absent ratio">
          <div className="flex flex-col items-center">
            <div className="relative my-3 mb-6 aspect-square w-full max-w-[240px]">
              <svg viewBox="0 0 280 280" className="h-full w-full -rotate-90">
                <circle cx="140" cy="140" r="120" fill="none" stroke="#EFEBDF" strokeWidth="30" />
                <circle cx="140" cy="140" r="120" fill="none" stroke="var(--present)" strokeWidth="30" strokeDasharray={`${presentArc} ${arc}`} className="transition-all duration-500" />
                <circle cx="140" cy="140" r="120" fill="none" stroke="#3b82f6" strokeWidth="30" strokeDasharray={`${leaveArc} ${arc}`} strokeDashoffset={-presentArc} className="transition-all duration-500" />
                <circle cx="140" cy="140" r="120" fill="none" stroke="var(--absent)" strokeWidth="30" strokeDasharray={`${absentArc} ${arc}`} strokeDashoffset={-(presentArc + leaveArc)} className="transition-all duration-500" />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="font-mono text-[2.25rem] font-semibold text-ink">{rate}%</span>
                <span className="font-mono text-[0.8125rem] tracking-[0.06em] text-muted">PRESENT</span>
              </div>
            </div>
            <div className="flex flex-wrap justify-center gap-x-5 gap-y-1">
              {[
                ['bg-present', 'Present', present.length],
                ['bg-blue-500', 'On Leave', onLeave.length],
                ['bg-absent', 'Absent', absent.length],
              ].map(([cls, label, n]) => (
                <span key={label as string} className="flex items-center gap-2 text-[0.78125rem] text-ink">
                  <span className={cn('size-[9px] rounded-[2px]', cls as string)} />
                  {label} <span className="font-mono text-muted">({n})</span>
                </span>
              ))}
            </div>
          </div>
        </Panel>
      </div>

      <Panel title="Top Contributions" subtitle="Highest active hours worked today" className="mt-5">
        <div className="flex h-[200px] items-end gap-3 border-b border-line pl-8 relative">
          {[0, 2, 4, 6].map((h) => (
            <span key={h} className="absolute left-0 font-mono text-[0.625rem] text-muted" style={{ bottom: `${(h / maxH) * 100}%` }}>{h}h</span>
          ))}
          {top.map((r) => {
            const h = hoursWorked(r);
            return (
              <div key={r.employee.id} className="flex h-full flex-1 flex-col items-center justify-end" title={`${r.employee.name}: ${h.toFixed(1)} hrs`}>
                <div className="w-full max-w-9 rounded-t-[3px] bg-ochre transition-all duration-500" style={{ height: `${Math.min(100, (h / maxH) * 100)}%` }} />
              </div>
            );
          })}
        </div>
        <div className="mt-2 flex gap-3 pl-8">
          {top.map((r) => (
            <span key={r.employee.id} className="flex-1 truncate text-center text-[0.6875rem] text-muted">{firstName(r.employee.name)}</span>
          ))}
        </div>
      </Panel>
    </>
  );
}
