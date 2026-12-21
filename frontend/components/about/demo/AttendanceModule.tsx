'use client';

import { useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { CalendarToggle } from '@/components/ledger';
import { cn } from '@/lib/utils';
import { useDemo } from './context';
import {
  DEMO_DAY, DEMO_MONTH, DEMO_TODAY, LEAVE_TYPES, BS_MONTHS, attendanceFor, dateIn, dayDate, fmtTime, hoursWorked,
  leaveOn, offDaysFor, type AttendanceRow,
} from './data';

type Report = 'daily' | 'late' | 'early' | 'monthly';
const REPORTS: { id: Report; label: string }[] = [
  { id: 'daily', label: 'Daily Attendance' },
  { id: 'late', label: 'Late Arrivals' },
  { id: 'early', label: 'Early Departures' },
  { id: 'monthly', label: 'Monthly Summary' },
];

const statusChip = (r: AttendanceRow) => {
  if (r.status === 'leave') return { label: 'On Leave', cls: 'bg-blue-50 text-blue-700' };
  if (r.status === 'present' || r.status === 'late') return { label: 'Present', cls: 'bg-emerald-50 text-emerald-700' };
  if (r.status === 'off') return { label: 'Weekly off', cls: 'bg-muted/60 text-muted-foreground' };
  if (r.status === 'holiday') return { label: 'Holiday', cls: 'bg-muted/60 text-muted-foreground' };
  return { label: 'Absent', cls: 'bg-rose-50 text-rose-700' };
};

export function AttendanceModule() {
  const { staff, holidays, weeklyOff, leaves } = useDemo();
  const [report, setReport] = useState<Report>('daily');
  const [offset, setOffset] = useState(0); // days before today
  const [cal, setCal] = useState<'ad' | 'bs'>('ad');

  const date = new Date(DEMO_TODAY.getTime() - offset * 86400000);
  const isToday = offset === 0;
  const rows = useMemo(
    () => staff.map((e) => attendanceFor(e, date, holidays, weeklyOff, leaves)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `date` is derived from offset
    [staff, holidays, weeklyOff, leaves, offset],
  );
  const label = dateIn(date, cal);
  const holidayToday = rows.find((r) => r.status === 'holiday')?.note;
  const allOff = rows.length > 0 && rows.every((r) => r.status === 'off');

  const lateRows = rows.filter((r) => r.lateBy > 0).sort((a, b) => b.lateBy - a.lateBy);
  const earlyRows = rows.filter((r) => r.earlyBy > 0).sort((a, b) => b.earlyBy - a.earlyBy);

  const monthly = useMemo(
    () =>
      staff.map((e) => {
        const off = offDaysFor(e, weeklyOff);
        let present = 0, absent = 0, leave = 0, late = 0, hours = 0, working = 0;
        for (let d = 1; d <= DEMO_DAY; d++) {
          const dt = dayDate(d);
          if (off.includes(dt.getDay())) continue;
          const r = attendanceFor(e, dt, holidays, weeklyOff, leaves);
          if (r.status === 'holiday') continue;
          working++;
          if (r.status === 'present' || r.status === 'late') { present++; hours += hoursWorked(r); }
          if (r.status === 'late') late++;
          if (r.status === 'absent') absent++;
          if (r.status === 'leave') leave++;
        }
        return { e, present, absent, leave, late, hours, working, onLeaveType: leaveOn(leaves, e, DEMO_TODAY)?.type };
      }),
    [staff, holidays, weeklyOff, leaves],
  );

  const title = { daily: 'Daily Attendance Roll', late: 'Late Arrivals', early: 'Early Departures', monthly: 'Monthly Summary' }[report];
  const sub =
    report === 'monthly'
      ? `${BS_MONTHS[DEMO_MONTH]} 2083, days 1 – ${DEMO_DAY}`
      : `${report === 'daily' ? 'Complete attendance records' : 'Records'} for ${label}`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-foreground">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{sub}</p>
        <div className="border-b border-border/60 py-3">
          <nav className="flex flex-wrap gap-2">
            {REPORTS.map((t) => (
              <button
                key={t.id}
                onClick={() => setReport(t.id)}
                className={cn(
                  'inline-flex items-center rounded-md border px-3 py-2 text-sm font-medium transition-colors',
                  report === t.id
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-transparent text-muted-foreground hover:border-border hover:bg-muted hover:text-foreground',
                )}
              >
                {t.label}
              </button>
            ))}
          </nav>
        </div>
      </div>

      {report !== 'monthly' && (
        <Card className="border-border/50 shadow-sm">
          <CardContent className="flex flex-wrap items-end gap-3 pt-2">
            <div className="min-w-[200px] flex-1">
              <p className="mb-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">Date</p>
              <div className="flex h-10 items-center gap-2 rounded-lg border border-input bg-muted/40 px-2">
                <button onClick={() => setOffset((o) => Math.min(o + 1, 20))} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Previous day">
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="flex-1 text-center font-mono text-sm">{label}</span>
                <button onClick={() => setOffset((o) => Math.max(o - 1, 0))} disabled={isToday} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30" aria-label="Next day">
                  <ChevronRight className="h-4 w-4" />
                </button>
                <CalendarDays className="h-4 w-4 text-muted-foreground" />
              </div>
            </div>
            <CalendarToggle value={cal} onChange={setCal} />
            <Button className="rounded-full px-5" onClick={() => setOffset(0)} disabled={isToday}>Today</Button>
          </CardContent>
        </Card>
      )}

      {report === 'daily' && (holidayToday || allOff) && (
        <div className={cn('flex flex-wrap items-center gap-2 rounded-lg border px-4 py-2.5 text-sm', holidayToday ? 'border-emerald-300/50 bg-emerald-50 text-emerald-700' : 'border-border bg-muted/40 text-muted-foreground')}>
          {holidayToday ? (
            <>
              <span className="font-semibold">Holiday:</span> <span>{holidayToday}</span>
              <span className="text-xs">— non-working day. Work today is paid as overtime.</span>
            </>
          ) : (
            <span>Weekly off — non-working day. Work today is paid as overtime.</span>
          )}
        </div>
      )}

      <Card className="border-border/50 shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>{report === 'monthly' ? 'Staff Summary' : 'Attendance Records'}</CardTitle>
            <CardDescription>
              {report === 'daily' && `All staff attendance for ${label}`}
              {report === 'late' && `${lateRows.length} arrived after the ${10}-minute grace period`}
              {report === 'early' && (isToday ? 'Nobody has checked out yet today. Pick an earlier day.' : `${earlyRows.length} left before 05:30 PM`)}
              {report === 'monthly' && 'Present, absent and leave days so far this month'}
            </CardDescription>
          </div>
          <span className="hidden rounded-md bg-blue-50 px-2 py-1 text-xs font-medium text-blue-700 @2xl:inline">
            {cal === 'ad' ? 'AD (Gregorian)' : 'BS (Bikram Sambat)'}
          </span>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {report === 'daily' && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>S.N.</TableHead>
                  <TableHead>Employee Name</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Check In</TableHead>
                  <TableHead>Check Out</TableHead>
                  <TableHead className="hidden @3xl:table-cell">Break Out</TableHead>
                  <TableHead className="hidden @3xl:table-cell">Break In</TableHead>
                  <TableHead>Hours Worked</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r, i) => {
                  const chip = statusChip(r);
                  return (
                    <TableRow key={r.employee.id}>
                      <TableCell>{i + 1}</TableCell>
                      <TableCell className="font-medium">
                        {r.employee.name}
                        {r.status === 'leave' && <span className="block text-xs font-normal text-muted-foreground">{r.note}</span>}
                      </TableCell>
                      <TableCell>
                        <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium', chip.cls)}>{chip.label}</span>
                        {r.status === 'late' && <span className="ml-1.5 text-xs text-amber-700">late {r.lateBy}m</span>}
                      </TableCell>
                      <TableCell>{fmtTime(r.checkIn)}</TableCell>
                      <TableCell>{fmtTime(r.checkOut)}</TableCell>
                      <TableCell className="hidden @3xl:table-cell">{fmtTime(r.breakOut)}</TableCell>
                      <TableCell className="hidden @3xl:table-cell">{fmtTime(r.breakIn)}</TableCell>
                      <TableCell>{hoursWorked(r).toFixed(2)} hrs</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}

          {(report === 'late' || report === 'early') && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>S.N.</TableHead>
                  <TableHead>Employee Name</TableHead>
                  <TableHead>{report === 'late' ? 'Check In' : 'Check Out'}</TableHead>
                  <TableHead>Expected</TableHead>
                  <TableHead>{report === 'late' ? 'Late By' : 'Early By'}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(report === 'late' ? lateRows : earlyRows).map((r, i) => (
                  <TableRow key={r.employee.id}>
                    <TableCell>{i + 1}</TableCell>
                    <TableCell className="font-medium">{r.employee.name}</TableCell>
                    <TableCell>{fmtTime(report === 'late' ? r.checkIn : r.checkOut)}</TableCell>
                    <TableCell className="text-muted-foreground">{report === 'late' ? '09:30 AM' : '05:30 PM'}</TableCell>
                    <TableCell>
                      <span className="inline-flex rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700">
                        {report === 'late' ? r.lateBy : r.earlyBy} min
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
                {(report === 'late' ? lateRows : earlyRows).length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5} className="py-10 text-center text-muted-foreground">No records for this day.</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          )}

          {report === 'monthly' && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead className="text-right">Working</TableHead>
                  <TableHead className="text-right">Present</TableHead>
                  <TableHead className="text-right">Late</TableHead>
                  <TableHead className="text-right">Leave</TableHead>
                  <TableHead className="text-right">Absent</TableHead>
                  <TableHead className="text-right">Hours</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {monthly.map((m) => (
                  <TableRow key={m.e.id}>
                    <TableCell className="font-medium">
                      {m.e.name}
                      {m.onLeaveType && <span className="block text-xs font-normal text-muted-foreground">{LEAVE_TYPES[m.onLeaveType].label} today</span>}
                    </TableCell>
                    <TableCell className="text-right">{m.working}</TableCell>
                    <TableCell className="text-right text-emerald-700">{m.present}</TableCell>
                    <TableCell className="text-right text-amber-700">{m.late}</TableCell>
                    <TableCell className="text-right text-blue-700">{m.leave}</TableCell>
                    <TableCell className={cn('text-right', m.absent ? 'font-semibold text-rose-700' : '')}>{m.absent}</TableCell>
                    <TableCell className="text-right">{m.hours.toFixed(1)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
