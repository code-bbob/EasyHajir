'use client';

import { useState } from 'react';
import { CalendarCheck, CalendarOff, Check, ClipboardList, Hourglass, Plus, Search, Wallet, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  EmptyState, LineTabs, Meter, PageHeader, Panel, PersonAvatar, Pill, Ticket, ledgerRow, ledgerTd, ledgerTh, npr,
} from '@/components/ledger';
import { cn } from '@/lib/utils';
import { useDemo } from './context';
import {
  BS_MONTHS, DEMO_DAY, DEMO_MONTH, LEAVE_TYPES, adRange, bsRange, computePay, dayDate, employeeById, firstName,
  leaveWorkingDays, monthDays, usedLeave, type LeaveRequest, type LeaveStatus, type LeaveType,
} from './data';

type Tab = LeaveStatus | 'all';
const STATUS_PILL: Record<LeaveStatus, { tone: 'ochre' | 'present' | 'absent' | 'muted'; label: string }> = {
  pending: { tone: 'ochre', label: 'Pending' },
  approved: { tone: 'present', label: 'Approved' },
  rejected: { tone: 'absent', label: 'Rejected' },
  cancelled: { tone: 'muted', label: 'Cancelled' },
};
const TYPES = Object.keys(LEAVE_TYPES) as LeaveType[];
const fieldCls = 'h-9 w-full rounded-[7px] border border-line bg-card px-3 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-ochre/30';
const labelCls = 'mb-1.5 block font-mono text-[0.625rem] font-semibold uppercase tracking-[0.1em] text-muted';

export function LeaveModule() {
  const { staff, leaves, setLeaves, holidays, weeklyOff, extraAbsences, go, toast } = useDemo();
  const [tab, setTab] = useState<Tab>('pending');
  const [search, setSearch] = useState('');
  const [rejecting, setRejecting] = useState<LeaveRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [newOpen, setNewOpen] = useState(false);
  const [form, setForm] = useState({ employeeId: staff[0]?.id ?? 1, type: 'annual' as LeaveType, from: DEMO_DAY + 2, to: DEMO_DAY + 3, reason: '' });

  const ids = new Set(staff.map((e) => e.id));
  const mine = leaves.filter((l) => ids.has(l.employeeId));
  const counts = {
    pending: mine.filter((l) => l.status === 'pending').length,
    approved: mine.filter((l) => l.status === 'approved').length,
    rejected: mine.filter((l) => l.status === 'rejected').length,
    cancelled: mine.filter((l) => l.status === 'cancelled').length,
    all: mine.length,
  };
  const days = (l: LeaveRequest) => leaveWorkingDays(l, holidays, weeklyOff);
  const approved = mine.filter((l) => l.status === 'approved');
  const awayToday = approved.filter((l) => l.from <= DEMO_DAY && l.to >= DEMO_DAY);
  const unpaidDays = approved.filter((l) => !LEAVE_TYPES[l.type].paid).reduce((s, l) => s + days(l), 0);
  const daysTaken = approved.reduce((s, l) => s + days(l), 0);

  const q = search.trim().toLowerCase();
  const visible = mine
    .filter((l) => tab === 'all' || l.status === tab)
    .filter((l) => !q || employeeById(l.employeeId).name.toLowerCase().includes(q) || LEAVE_TYPES[l.type].label.toLowerCase().includes(q))
    .sort((a, b) => a.from - b.from);

  const upcoming = mine
    .filter((l) => (l.status === 'approved' || l.status === 'pending') && l.to >= DEMO_DAY && l.from <= DEMO_DAY + 14)
    .sort((a, b) => a.from - b.from);

  const setStatus = (l: LeaveRequest, status: LeaveStatus, rejectedReason?: string) => {
    const e = employeeById(l.employeeId);
    if (status === 'approved' && !LEAVE_TYPES[l.type].paid && e.salaryType === 'monthly') {
      const before = computePay(e, holidays, weeklyOff, leaves, extraAbsences);
      const perDay = before.perDay;
      toast(`Approved. ${days(l)} unpaid day${days(l) === 1 ? '' : 's'} × ${npr(perDay)} = ${npr(days(l) * perDay)} comes off ${firstName(e.name)}'s ${BS_MONTHS[DEMO_MONTH]} pay.`);
    } else {
      const verb = { approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled', pending: 'Updated' }[status];
      toast(`${verb} ${firstName(e.name)}'s ${LEAVE_TYPES[l.type].label.toLowerCase()}.`);
    }
    setLeaves((all) => all.map((x) => (x.id === l.id ? { ...x, status, rejectedReason } : x)));
  };

  const submitNew = () => {
    const to = Math.max(form.from, form.to);
    setLeaves((all) => [...all, { id: Date.now(), employeeId: form.employeeId, type: form.type, from: form.from, to, reason: form.reason, status: 'pending' }]);
    setNewOpen(false);
    setTab('pending');
    toast(`Request added for ${firstName(employeeById(form.employeeId).name)}. Approve it from the Pending tab.`);
  };

  const formEmployee = employeeById(form.employeeId);
  const formAvailable = LEAVE_TYPES[form.type].quota - usedLeave(formEmployee, form.type, leaves, holidays, weeklyOff);
  const dayOptions = Array.from({ length: monthDays(2083, DEMO_MONTH) - DEMO_DAY + 1 }, (_, i) => DEMO_DAY + i);

  return (
    <>
      <PageHeader
        title="Leave"
        eyebrow={`Leave register — 2026 · ${counts.pending} awaiting approval`}
        actions={
          <>
            <select aria-label="Year" defaultValue="2026" className="h-9 rounded-[7px] border border-line bg-card px-2.5 font-mono text-sm text-ink">
              <option>2026</option>
            </select>
            <Button className="h-9 rounded-[7px] bg-ink px-4 text-card hover:bg-ink/90" onClick={() => setNewOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" /> New request
            </Button>
          </>
        }
      />

      <div className="mb-9 grid grid-cols-1 gap-5 @xl:grid-cols-2 @4xl:grid-cols-4">
        <Ticket flag={counts.pending > 0} label="Awaiting approval" value={counts.pending}
          meta={counts.pending ? 'Requests need a decision' : 'All caught up'} foot="NO. 001 — PENDING"
          icon={<Hourglass className="size-[15px]" />} iconBg="#F1D3CF" iconColor="var(--absent)"
          valueColor={counts.pending ? 'text-absent' : 'text-ink'} onClick={() => setTab('pending')} />
        <Ticket label="Away today" value={awayToday.length}
          meta={awayToday.length ? awayToday.map((l) => firstName(employeeById(l.employeeId).name)).join(', ') : 'Everyone is in'}
          foot="NO. 002 — ON LEAVE" icon={<CalendarOff className="size-[15px]" />} iconBg="var(--ochre-soft)" iconColor="var(--ochre)" valueColor="text-ochre" />
        <Ticket label="Days taken in 2026" value={daysTaken} meta={`${counts.approved} approved request${counts.approved === 1 ? '' : 's'}`}
          foot="NO. 003 — APPROVED" icon={<CalendarCheck className="size-[15px]" />} iconBg="var(--present-soft)" iconColor="var(--present)"
          valueColor="text-present" onClick={() => setTab('approved')} />
        <Ticket label="Unpaid days" value={unpaidDays} meta="Deducted in the monthly pay run" foot="NO. 004 — UNPAID"
          icon={<Wallet className="size-[15px]" />} iconBg="#EEF0F3" iconColor="var(--ink)" onClick={() => go('payroll')} />
      </div>

      <div className="mb-5 grid grid-cols-1 gap-5 @5xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Panel title="Requests" subtitle="Approve or reject requests. Only working days count against balances.">
          <LineTabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'pending', label: 'Pending', count: counts.pending },
              { value: 'approved', label: 'Approved', count: counts.approved },
              { value: 'rejected', label: 'Rejected', count: counts.rejected },
              { value: 'cancelled', label: 'Cancelled', count: counts.cancelled },
              { value: 'all', label: 'All', count: counts.all },
            ]}
          />
          <label className="relative mt-3 block @xl:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or leave type"
              className="h-8 w-full rounded-[7px] border border-line bg-paper/40 pl-8 pr-3 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-ochre/30" />
          </label>
          {visible.length === 0 ? (
            <EmptyState icon={<ClipboardList className="h-10 w-10" />} title={tab === 'pending' ? 'All caught up' : 'No requests'}>
              {tab === 'pending' ? 'There are no leave requests waiting for you.' : 'Nothing in this list.'}
            </EmptyState>
          ) : (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full border-separate border-spacing-0">
                <thead>
                  <tr>
                    <th className={ledgerTh}>Employee</th>
                    <th className={ledgerTh}>Leave</th>
                    <th className={ledgerTh}>Dates</th>
                    <th className={cn(ledgerTh, 'text-right')}>{tab === 'all' ? 'Status' : ''}</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((l) => {
                    const e = employeeById(l.employeeId);
                    const paid = LEAVE_TYPES[l.type].paid;
                    return (
                      <tr key={l.id} className={ledgerRow}>
                        <td className={ledgerTd}>
                          <div className="flex items-center gap-2.5">
                            <PersonAvatar name={e.name} id={e.id} />
                            <div className="min-w-0">
                              <p className="font-medium text-ink">{e.name}</p>
                              <p className="max-w-[180px] truncate text-[0.75rem] text-muted">
                                {l.status === 'rejected' && l.rejectedReason ? `Rejected: ${l.rejectedReason}` : l.reason ? `“${l.reason}”` : <span className="font-mono">{e.code}</span>}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className={ledgerTd}>
                          <p className="text-ink">{LEAVE_TYPES[l.type].label}</p>
                          <p className="mt-0.5"><Pill tone={paid ? 'present' : 'absent'}>{paid ? 'Paid' : 'Unpaid'}</Pill></p>
                        </td>
                        <td className={ledgerTd}>
                          <p className="text-[0.8125rem] text-ink">
                            {adRange(l.from, l.to)}, {dayDate(l.from).getFullYear()}
                            <span className="ml-1.5 font-mono text-[0.75rem] text-muted">· {days(l)}d</span>
                          </p>
                          <p className="text-[0.6875rem] text-muted">{bsRange(l.from, l.to)}, 2083 BS</p>
                        </td>
                        <td className={cn(ledgerTd, 'text-right')}>
                          {l.status === 'pending' ? (
                            <div className="flex items-center justify-end gap-1.5">
                              <button onClick={() => { setRejecting(l); setRejectReason(''); }}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-[7px] border border-line bg-card text-absent hover:bg-absent-soft"
                                aria-label={`Reject ${e.name}'s request`} title="Reject">
                                <X className="h-4 w-4" />
                              </button>
                              <button onClick={() => setStatus(l, 'approved')}
                                className="inline-flex h-8 items-center gap-1 rounded-[7px] bg-ink px-3 text-xs font-medium text-card hover:bg-ink/90">
                                <Check className="h-3.5 w-3.5" /> Approve
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center justify-end gap-2">
                              {tab === 'all' && <Pill tone={STATUS_PILL[l.status].tone}>{STATUS_PILL[l.status].label}</Pill>}
                              {l.status === 'approved' && (
                                <button onClick={() => setStatus(l, 'cancelled')} className="font-mono text-[0.6875rem] text-muted hover:text-absent">Cancel</button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <div className="flex min-w-0 flex-col gap-5">
          <Panel title="Who's away" subtitle="Approved and pending leave in the next 14 days">
            {upcoming.length === 0 ? (
              <p className="py-6 text-center text-[0.8125rem] text-muted">Nobody is off in the next two weeks.</p>
            ) : (
              <ul className="divide-y divide-line">
                {upcoming.slice(0, 6).map((l) => {
                  const e = employeeById(l.employeeId);
                  const d = dayDate(l.from);
                  const now = l.from <= DEMO_DAY;
                  return (
                    <li key={l.id} className="flex items-center gap-3 py-2.5">
                      <div className="w-10 text-center">
                        <p className="font-mono text-base font-semibold leading-none text-ink">{d.getDate()}</p>
                        <p className="font-mono text-[0.625rem] uppercase text-muted">{d.toLocaleString('en', { month: 'short' })}</p>
                      </div>
                      <PersonAvatar name={e.name} id={e.id} size={26} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[0.8125rem] text-ink">{e.name}</p>
                        <p className="text-[0.6875rem] text-muted">{LEAVE_TYPES[l.type].label} · {days(l)} day{days(l) === 1 ? '' : 's'}</p>
                      </div>
                      <Pill tone={l.status === 'pending' ? 'ochre' : now ? 'absent' : 'present'}>
                        {l.status === 'pending' ? 'Pending' : now ? 'Away' : 'Booked'}
                      </Pill>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          <Panel title="Leave types" subtitle="Days used of days allocated, 2026"
            action={<button onClick={() => go('settings')} className="font-mono text-[0.6875rem] text-ochre hover:underline">Manage →</button>}>
            <ul className="space-y-3.5">
              {TYPES.map((t) => {
                const allocated = LEAVE_TYPES[t].quota * staff.length;
                const used = staff.reduce((s, e) => s + usedLeave(e, t, leaves, holidays, weeklyOff), 0);
                return (
                  <li key={t}>
                    <div className="mb-1 flex items-center justify-between gap-2 text-[0.8125rem]">
                      <span className="flex items-center gap-2 text-ink">
                        {LEAVE_TYPES[t].label}
                        {!LEAVE_TYPES[t].paid && <Pill tone="absent">Unpaid</Pill>}
                      </span>
                      <span className="font-mono text-[0.75rem] text-muted">{used} / {allocated}</span>
                    </div>
                    <Meter value={used} max={allocated} tone={LEAVE_TYPES[t].paid ? 'ochre' : 'absent'} />
                  </li>
                );
              })}
            </ul>
          </Panel>
        </div>
      </div>

      <Panel title="Balances" subtitle="Days available of days allocated, per person and leave type">
        <div className="overflow-x-auto">
          <table className="w-full border-separate border-spacing-0">
            <thead>
              <tr>
                <th className={ledgerTh}>Employee</th>
                {TYPES.map((t) => <th key={t} className={cn(ledgerTh, 'min-w-[110px]')}>{LEAVE_TYPES[t].label.replace(/ Leave$/, '')}</th>)}
              </tr>
            </thead>
            <tbody>
              {staff.map((e) => (
                <tr key={e.id} className={ledgerRow}>
                  <td className={ledgerTd}>
                    <div className="flex items-center gap-2.5">
                      <PersonAvatar name={e.name} id={e.id} size={26} />
                      <span className="text-ink">{e.name}</span>
                    </div>
                  </td>
                  {TYPES.map((t) => {
                    const allocated = LEAVE_TYPES[t].quota;
                    const used = usedLeave(e, t, leaves, holidays, weeklyOff);
                    const available = Math.max(0, allocated - used);
                    const low = available <= Math.max(1, allocated * 0.2);
                    return (
                      <td key={t} className={ledgerTd}>
                        <p className={cn('font-mono text-[0.8125rem]', low ? 'text-absent' : 'text-ink')}>
                          {available}<span className="text-muted"> / {allocated}</span>
                        </p>
                        <div className="mt-1 w-20"><Meter value={used} max={allocated} tone={low ? 'absent' : 'ochre'} /></div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Dialog open={!!rejecting} onOpenChange={(o) => !o && setRejecting(null)}>
        <DialogContent className="max-w-md rounded-xl border-line bg-card">
          <DialogHeader>
            <DialogTitle className="font-heading text-xl">Reject request</DialogTitle>
            <DialogDescription>
              {rejecting && `${employeeById(rejecting.employeeId).name} · ${LEAVE_TYPES[rejecting.type].label} · ${adRange(rejecting.from, rejecting.to)}`}
            </DialogDescription>
          </DialogHeader>
          <label className="block">
            <span className={labelCls}>Reason (shown to the employee)</span>
            <textarea rows={3} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="e.g. Stock count that week"
              className="w-full rounded-[7px] border border-line bg-card px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-ochre/30" />
          </label>
          <DialogFooter>
            <Button variant="outline" className="rounded-[7px]" onClick={() => setRejecting(null)}>Keep pending</Button>
            <Button className="rounded-[7px] bg-absent text-card hover:bg-absent/90"
              onClick={() => { if (rejecting) setStatus(rejecting, 'rejected', rejectReason || undefined); setRejecting(null); }}>
              Reject request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="max-w-lg rounded-xl border-line bg-card">
          <DialogHeader>
            <DialogTitle className="font-heading text-xl">New leave request</DialogTitle>
            <DialogDescription>Weekly offs and holidays inside the dates don&apos;t use up the balance.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="sm:col-span-2">
              <span className={labelCls}>Employee</span>
              <select className={fieldCls} value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: Number(e.target.value) })}>
                {staff.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            </label>
            <label className="sm:col-span-2">
              <span className={labelCls}>Leave type</span>
              <select className={fieldCls} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as LeaveType })}>
                {TYPES.map((t) => <option key={t} value={t}>{LEAVE_TYPES[t].label}</option>)}
              </select>
            </label>
            <label>
              <span className={labelCls}>From ({BS_MONTHS[DEMO_MONTH]})</span>
              <select className={cn(fieldCls, 'font-mono')} value={form.from} onChange={(e) => setForm({ ...form, from: Number(e.target.value), to: Math.max(form.to, Number(e.target.value)) })}>
                {dayOptions.map((d) => <option key={d} value={d}>{d} · {adRange(d, d)}</option>)}
              </select>
            </label>
            <label>
              <span className={labelCls}>To</span>
              <select className={cn(fieldCls, 'font-mono')} value={form.to} onChange={(e) => setForm({ ...form, to: Number(e.target.value) })}>
                {dayOptions.filter((d) => d >= form.from).map((d) => <option key={d} value={d}>{d} · {adRange(d, d)}</option>)}
              </select>
            </label>
          </div>
          <div className="flex items-center justify-between rounded-[7px] border border-line bg-paper/50 px-3 py-2 text-[0.8125rem] text-muted">
            <span>
              <Pill tone={LEAVE_TYPES[form.type].paid ? 'present' : 'absent'}>{LEAVE_TYPES[form.type].paid ? 'Paid' : 'Unpaid'}</Pill>
              {!LEAVE_TYPES[form.type].paid && <span className="ml-2">deducted from salary</span>}
            </span>
            <span className="font-mono">{formAvailable} of {LEAVE_TYPES[form.type].quota} days left</span>
          </div>
          <label className="block">
            <span className={labelCls}>Reason</span>
            <input className={fieldCls} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Optional" />
          </label>
          <DialogFooter>
            <Button variant="outline" className="rounded-[7px]" onClick={() => setNewOpen(false)}>Cancel</Button>
            <Button className="rounded-[7px] bg-ink text-card hover:bg-ink/90" onClick={submitNew}>Create request</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
