'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  CalendarCheck,
  CalendarDays,
  CalendarOff,
  Check,
  ClipboardList,
  Hourglass,
  Loader2,
  Plus,
  Search,
  SlidersHorizontal,
  Wallet,
  X,
} from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { useAuth } from '@/lib/hooks/useAuth';
import { useDateFormatPreference } from '@/hooks/use-date-format';
import { buttonVariants, Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AdCalendar } from '@/components/ad-calendar';
import { NepaliBSCalendar } from '@/components/nepali-bs-calendar';
import { getInitialCalendarSelection, type CalendarSelection } from '@/lib/calendar-sync';
import { cn } from '@/lib/utils';
import {
  CalendarToggle,
  EmptyState,
  LineTabs,
  Meter,
  PageHeader,
  Panel,
  PersonAvatar,
  Pill,
  Ticket,
  ledgerRow,
  ledgerTd,
  ledgerTh,
  npr,
} from '@/components/ledger';

type LeaveType = {
  id: number;
  name: string;
  code: string;
  active: boolean;
  is_paid?: boolean;
  default_days?: number;
};

type LeaveBalance = {
  id: number;
  employee: { id: number; name: string; employee_code: string };
  leave_type: LeaveType;
  year: number;
  allocated_days: number;
  used_days: number;
  available_days: number;
};

type LeaveRequestItem = {
  id: number;
  employee: { id: number; name: string; employee_code: string };
  leave_type: LeaveType;
  start_date: string;
  start_date_bs: string | null;
  end_date: string;
  end_date_bs: string | null;
  leave_duration: 'full' | 'am' | 'pm';
  days: number;
  reason?: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  rejected_reason?: string;
  leave_paid_amount?: number | null;
  created_at: string;
};

type LeaveEmployee = { id: number; name: string; employee_code: string };

type StatusTab = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'all';

const STATUS_PILL: Record<LeaveRequestItem['status'], { tone: 'ochre' | 'present' | 'absent' | 'muted'; label: string }> = {
  pending: { tone: 'ochre', label: 'Pending' },
  approved: { tone: 'present', label: 'Approved' },
  rejected: { tone: 'absent', label: 'Rejected' },
  cancelled: { tone: 'muted', label: 'Cancelled' },
};

const AD_MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const BS_MONTHS_SHORT = ['Baisakh', 'Jestha', 'Asar', 'Shrawan', 'Bhadra', 'Aswin', 'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra'];

/** "Dec 23 – 24, 2026" / "Dec 30 – Jan 2, 2027" from two YYYY-MM-DD strings. */
function prettyRange(start: string, end: string, months: string[]) {
  const [y1, m1, d1] = start.split('-').map(Number);
  const [y2, m2, d2] = end.split('-').map(Number);
  const a = `${months[m1 - 1]} ${d1}`;
  if (start === end) return `${a}, ${y1}`;
  if (y1 === y2 && m1 === m2) return `${a} – ${d2}, ${y1}`;
  if (y1 === y2) return `${a} – ${months[m2 - 1]} ${d2}, ${y1}`;
  return `${a}, ${y1} – ${months[m2 - 1]} ${d2}, ${y2}`;
}

const DURATION_LABELS: Record<string, string> = { full: 'Full day', am: 'First half', pm: 'Second half' };

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const addDaysIso = (iso: string, n: number) => {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
};
const errorText = (err: unknown, fallback: string) => {
  const e = err as { response?: { data?: { error?: unknown } }; message?: string };
  const detail = e?.response?.data?.error ?? e?.message ?? fallback;
  return typeof detail === 'string' ? detail : JSON.stringify(detail);
};

function LeaveDateField({
  placeholder,
  selection,
  dateFormat,
  onSelectionChange,
}: {
  placeholder: string;
  selection: CalendarSelection;
  dateFormat: 'ad' | 'bs';
  onSelectionChange: (selection: CalendarSelection) => void;
}) {
  const [open, setOpen] = useState(false);
  const value = selection[dateFormat];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        type="button"
        className={cn(
          buttonVariants({ variant: 'outline' }),
          'h-9 w-full justify-between gap-3 rounded-[7px] border-line bg-card px-3 text-left text-sm font-normal',
          !value && 'text-muted',
        )}
      >
        <span className="truncate font-mono text-sm text-ink">{value || placeholder}</span>
        <CalendarDays className="size-4 shrink-0 text-muted" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 rounded-xl border-line p-2 shadow-lg">
        {dateFormat === 'ad' ? (
          <AdCalendar selectedDate={selection.ad} onDateSelect={(next) => { onSelectionChange(next); setOpen(false); }} />
        ) : (
          <NepaliBSCalendar selectedDate={selection.bs} onDateSelect={(next) => { onSelectionChange(next); setOpen(false); }} />
        )}
      </PopoverContent>
    </Popover>
  );
}

const fieldCls =
  'h-9 w-full rounded-[7px] border border-line bg-card px-3 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-ochre/30';
const labelCls = 'mb-1.5 block font-mono text-[0.625rem] font-semibold uppercase tracking-[0.1em] text-muted';

export default function LeavePage() {
  const { user, loading: authLoading, isAuthenticated } = useAuth();
  const router = useRouter();
  const { dateFormat } = useDateFormatPreference();
  const isAdmin = Boolean(user?.is_admin);

  const [year, setYear] = useState(new Date().getFullYear());
  const [employees, setEmployees] = useState<LeaveEmployee[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [requests, setRequests] = useState<LeaveRequestItem[]>([]);
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey((k) => k + 1);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const [tab, setTab] = useState<StatusTab>('pending');
  const [requestSearch, setRequestSearch] = useState('');
  const [balanceSearch, setBalanceSearch] = useState('');
  const [balancePage, setBalancePage] = useState(1);

  const [newOpen, setNewOpen] = useState(false);
  const [allocOpen, setAllocOpen] = useState(false);
  const [rejecting, setRejecting] = useState<LeaveRequestItem | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated) router.push('/login');
  }, [authLoading, isAuthenticated, router]);

  useEffect(() => {
    if (authLoading || !isAuthenticated || !isAdmin) return;
    let cancelled = false;
    (async () => {
      try {
        const [typesRes, reqsRes, balsRes, empRes] = await Promise.all([
          apiClient.leave.types(),
          apiClient.leave.adminRequests({ year }),
          apiClient.leave.adminBalances({ year }),
          apiClient.employees.listAllWithFilters(),
        ]);
        if (cancelled) return;
        setLeaveTypes(typesRes.leave_types || []);
        setRequests(reqsRes.requests || []);
        setBalances(balsRes.balances || []);
        const items: LeaveEmployee[] = Array.isArray(empRes?.results) ? empRes.results : [];
        setEmployees(
          items
            .map((e) => ({ id: e.id, name: e.name, employee_code: e.employee_code }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
        setError(null);
      } catch (err) {
        if (!cancelled) setError(errorText(err, 'Failed to load leave data'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [authLoading, isAuthenticated, isAdmin, year, reloadKey]);

  const runAction = async (r: LeaveRequestItem, action: 'approve' | 'reject' | 'cancel', reason?: string) => {
    setBusyId(r.id);
    setError(null);
    try {
      await apiClient.leave.action(r.id, { action, reason });
      const verb = action === 'approve' ? 'Approved' : action === 'reject' ? 'Rejected' : 'Cancelled';
      setNotice(`${verb} ${r.employee.name}'s ${r.leave_type.name.toLowerCase()}.`);
      reload();
    } catch (err) {
      setError(errorText(err, 'Action failed'));
    } finally {
      setBusyId(null);
    }
  };

  // ---- derived data ----
  const today = todayIso();
  const horizon = addDaysIso(today, 14);
  const typeById = useMemo(() => new Map(leaveTypes.map((t) => [t.id, t])), [leaveTypes]);
  const isPaid = (t: LeaveType) => typeById.get(t.id)?.is_paid ?? t.is_paid ?? true;

  const counts: Record<StatusTab, number> = {
    pending: 0, approved: 0, rejected: 0, cancelled: 0, all: requests.length,
  };
  for (const r of requests) counts[r.status]++;

  const awayToday = requests.filter((r) => r.status === 'approved' && r.start_date <= today && r.end_date >= today);
  const approved = requests.filter((r) => r.status === 'approved');
  const daysTaken = approved.reduce((s, r) => s + (Number(r.days) || 0), 0);
  const unpaidDays = approved.filter((r) => !isPaid(r.leave_type)).reduce((s, r) => s + (Number(r.days) || 0), 0);

  const upcoming = requests
    .filter((r) => (r.status === 'approved' || r.status === 'pending') && r.end_date >= today && r.start_date <= horizon)
    .sort((a, b) => a.start_date.localeCompare(b.start_date));

  const visibleRequests = useMemo(() => {
    const q = requestSearch.trim().toLowerCase();
    return requests
      .filter((r) => tab === 'all' || r.status === tab)
      .filter((r) => !q || r.employee.name.toLowerCase().includes(q) || r.leave_type.name.toLowerCase().includes(q))
      .sort((a, b) => (tab === 'pending' ? a.start_date.localeCompare(b.start_date) : b.start_date.localeCompare(a.start_date)));
  }, [requests, tab, requestSearch]);

  // Balance matrix: one row per employee, one column per active leave type.
  const activeTypes = leaveTypes.filter((t) => t.active);
  const matrix = useMemo(() => {
    const byEmp = new Map<number, { employee: LeaveBalance['employee']; cells: Map<number, LeaveBalance> }>();
    for (const b of balances) {
      if (!byEmp.has(b.employee.id)) byEmp.set(b.employee.id, { employee: b.employee, cells: new Map() });
      byEmp.get(b.employee.id)!.cells.set(b.leave_type.id, b);
    }
    const q = balanceSearch.trim().toLowerCase();
    return [...byEmp.values()]
      .filter((r) => !q || r.employee.name.toLowerCase().includes(q) || r.employee.employee_code.toLowerCase().includes(q))
      .sort((a, b) => a.employee.name.localeCompare(b.employee.name));
  }, [balances, balanceSearch]);
  const PAGE = 12;
  const pages = Math.max(1, Math.ceil(matrix.length / PAGE));
  const page = Math.min(balancePage, pages);

  const typeUsage = activeTypes.map((t) => {
    const rows = balances.filter((b) => b.leave_type.id === t.id);
    return {
      type: t,
      allocated: rows.reduce((s, b) => s + (b.allocated_days || 0), 0),
      used: rows.reduce((s, b) => s + (b.used_days || 0), 0),
    };
  });

  const fmtRange = (r: LeaveRequestItem) => {
    const bsFirst = dateFormat === 'bs' && r.start_date_bs;
    return bsFirst ? prettyRange(r.start_date_bs!, r.end_date_bs!, BS_MONTHS_SHORT) : prettyRange(r.start_date, r.end_date, AD_MONTHS_SHORT);
  };
  const altRange = (r: LeaveRequestItem) => {
    const bsFirst = dateFormat === 'bs' && r.start_date_bs;
    if (bsFirst) return prettyRange(r.start_date, r.end_date, AD_MONTHS_SHORT);
    return r.start_date_bs ? `${prettyRange(r.start_date_bs, r.end_date_bs ?? r.start_date_bs, BS_MONTHS_SHORT)} BS` : null;
  };

  if (authLoading || (loading && isAdmin)) {
    return (
      <div className="flex-1 px-4 sm:px-6 lg:px-10 py-7 w-full space-y-6">
        <Skeleton className="h-12 w-56" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-36 w-full" />)}
        </div>
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  if (isAuthenticated && !isAdmin) {
    return (
      <div className="flex-1 px-4 sm:px-6 lg:px-10 py-7">
        <div className="rounded-xl border border-ochre/30 bg-ochre-soft p-4 text-sm text-ink">
          Leave management is for administrators. You can request leave from{' '}
          <Link href="/my-leave" className="underline">My Leave</Link>.
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 px-4 sm:px-6 lg:px-10 py-7 w-full">
      <PageHeader
        title="Leave"
        eyebrow={`Leave register — ${year} · ${counts.pending} awaiting approval`}
        actions={
          <>
            <select
              aria-label="Year"
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="h-9 rounded-[7px] border border-line bg-card px-2.5 font-mono text-sm text-ink"
            >
              {Array.from({ length: 4 }, (_, i) => new Date().getFullYear() - 2 + i).map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
            <Button variant="outline" className="h-9 rounded-[7px] bg-card px-4" onClick={() => setAllocOpen(true)}>
              <SlidersHorizontal className="mr-1.5 h-4 w-4" /> Allocate days
            </Button>
            <Button className="h-9 rounded-[7px] bg-ink px-4 text-card hover:bg-ink/90" onClick={() => setNewOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" /> New request
            </Button>
          </>
        }
      />

      {error && <div className="mb-6 rounded-xl border border-[#D9BFB2] bg-absent-soft px-4 py-3 text-sm text-absent">{error}</div>}
      {notice && (
        <div className="mb-6 flex items-center justify-between gap-3 rounded-xl border border-present/30 bg-present-soft px-4 py-3 text-sm text-present">
          <span className="flex items-center gap-2"><Check className="h-4 w-4" /> {notice}</span>
          <button onClick={() => setNotice(null)} className="font-mono text-xs opacity-70 hover:opacity-100">Dismiss</button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-9">
        <Ticket
          flag={counts.pending > 0}
          label="Awaiting approval"
          value={counts.pending}
          meta={counts.pending ? 'Requests need a decision' : 'All caught up'}
          foot="NO. 001 — PENDING"
          icon={<Hourglass className="size-[15px]" />}
          iconBg="#F1D3CF"
          iconColor="var(--absent)"
          valueColor={counts.pending ? 'text-absent' : 'text-ink'}
          onClick={() => setTab('pending')}
        />
        <Ticket
          label="Away today"
          value={awayToday.length}
          meta={awayToday.length ? awayToday.map((r) => r.employee.name.split(' ')[0]).slice(0, 3).join(', ') : 'Everyone is in'}
          foot="NO. 002 — ON LEAVE"
          icon={<CalendarOff className="size-[15px]" />}
          iconBg="var(--ochre-soft)"
          iconColor="var(--ochre)"
          valueColor="text-ochre"
        />
        <Ticket
          label={`Days taken in ${year}`}
          value={daysTaken}
          meta={`${counts.approved} approved request${counts.approved === 1 ? '' : 's'}`}
          foot="NO. 003 — APPROVED"
          icon={<CalendarCheck className="size-[15px]" />}
          iconBg="var(--present-soft)"
          iconColor="var(--present)"
          valueColor="text-present"
          onClick={() => setTab('approved')}
        />
        <Ticket
          label="Unpaid days"
          value={unpaidDays}
          meta="Deducted in the monthly pay run"
          foot="NO. 004 — UNPAID"
          icon={<Wallet className="size-[15px]" />}
          iconBg="#EEF0F3"
          iconColor="var(--ink)"
          onClick={() => router.push('/admin-payroll')}
        />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-5 mb-5">
        <Panel
          title="Requests"
          subtitle="Approve or reject requests. Only working days count against balances."
        >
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
          <label className="relative mt-3 block sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <input
              value={requestSearch}
              onChange={(e) => setRequestSearch(e.target.value)}
              placeholder="Search name or leave type"
              className="h-8 w-full rounded-[7px] border border-line bg-paper/40 pl-8 pr-3 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-ochre/30"
            />
          </label>
          {visibleRequests.length === 0 ? (
            <EmptyState icon={<ClipboardList className="h-10 w-10" />} title={tab === 'pending' ? 'All caught up' : 'No requests'}>
              {tab === 'pending' ? 'There are no leave requests waiting for you.' : `No ${tab === 'all' ? '' : tab + ' '}requests in ${year}.`}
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
                  {visibleRequests.map((r) => {
                    const paid = isPaid(r.leave_type);
                    return (
                      <tr key={r.id} className={ledgerRow}>
                        <td className={ledgerTd}>
                          <div className="flex items-center gap-2.5">
                            <PersonAvatar name={r.employee.name} id={r.employee.id} />
                            <div className="min-w-0">
                              <p className="font-medium text-ink">{r.employee.name}</p>
                              <p className="max-w-[180px] truncate text-[0.75rem] text-muted" title={r.reason || r.rejected_reason || ''}>
                                {r.status === 'rejected' && r.rejected_reason
                                  ? `Rejected: ${r.rejected_reason}`
                                  : r.reason ? `“${r.reason}”` : <span className="font-mono">{r.employee.employee_code}</span>}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className={ledgerTd}>
                          <p className="text-ink">{r.leave_type.name}</p>
                          <p className="mt-0.5 flex items-center gap-1.5">
                            <Pill tone={paid ? 'present' : 'absent'}>{paid ? 'Paid' : 'Unpaid'}</Pill>
                            {r.leave_duration !== 'full' && <Pill>{DURATION_LABELS[r.leave_duration]}</Pill>}
                          </p>
                        </td>
                        <td className={ledgerTd}>
                          <p className="text-[0.8125rem] text-ink">
                            {fmtRange(r)}
                            <span className="ml-1.5 font-mono text-[0.75rem] text-muted">· {r.days}d</span>
                          </p>
                          <p className="text-[0.6875rem] text-muted">
                            {altRange(r)}
                            {typeof r.leave_paid_amount === 'number' && (
                              <span className="ml-2 text-present">{npr(r.leave_paid_amount)} paid</span>
                            )}
                          </p>
                        </td>
                        <td className={cn(ledgerTd, 'text-right')}>
                          {r.status === 'pending' ? (
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                disabled={busyId === r.id}
                                onClick={() => { setRejecting(r); setRejectReason(''); }}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-[7px] border border-line bg-card text-absent hover:bg-absent-soft disabled:opacity-50"
                                aria-label={`Reject ${r.employee.name}'s request`}
                                title="Reject"
                              >
                                <X className="h-4 w-4" />
                              </button>
                              <button
                                disabled={busyId === r.id}
                                onClick={() => runAction(r, 'approve')}
                                className="inline-flex h-8 items-center gap-1 rounded-[7px] bg-ink px-3 text-xs font-medium text-card hover:bg-ink/90 disabled:opacity-50"
                              >
                                {busyId === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                                Approve
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center justify-end gap-2">
                              {tab === 'all' && <Pill tone={STATUS_PILL[r.status].tone}>{STATUS_PILL[r.status].label}</Pill>}
                              {r.status === 'approved' && (
                                <button
                                  disabled={busyId === r.id}
                                  onClick={() => runAction(r, 'cancel')}
                                  className="font-mono text-[0.6875rem] text-muted hover:text-absent"
                                >
                                  Cancel
                                </button>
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
                {upcoming.slice(0, 7).map((r) => {
                  const [, m, d] = r.start_date.split('-');
                  const month = new Date(2000, Number(m) - 1, 1).toLocaleString('en', { month: 'short' });
                  const now = r.start_date <= today;
                  return (
                    <li key={r.id} className="flex items-center gap-3 py-2.5">
                      <div className="w-10 text-center">
                        <p className="font-mono text-base font-semibold leading-none text-ink">{Number(d)}</p>
                        <p className="font-mono text-[0.625rem] uppercase text-muted">{month}</p>
                      </div>
                      <PersonAvatar name={r.employee.name} id={r.employee.id} size={26} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[0.8125rem] text-ink">{r.employee.name}</p>
                        <p className="text-[0.6875rem] text-muted">
                          {r.leave_type.name} · {r.days} day{Number(r.days) === 1 ? '' : 's'}
                        </p>
                      </div>
                      <Pill tone={r.status === 'pending' ? 'ochre' : now ? 'absent' : 'present'}>
                        {r.status === 'pending' ? 'Pending' : now ? 'Away' : 'Booked'}
                      </Pill>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          <Panel
            title="Leave types"
            subtitle={`Days used of days allocated, ${year}`}
            action={<Link href="/settings" className="font-mono text-[0.6875rem] text-ochre hover:underline">Manage →</Link>}
          >
            <ul className="space-y-3.5">
              {typeUsage.map(({ type, allocated, used }) => (
                <li key={type.id}>
                  <div className="mb-1 flex items-center justify-between gap-2 text-[0.8125rem]">
                    <span className="flex items-center gap-2 text-ink">
                      {type.name}
                      {type.is_paid === false && <Pill tone="absent">Unpaid</Pill>}
                    </span>
                    <span className="font-mono text-[0.75rem] text-muted">{used} / {allocated}</span>
                  </div>
                  <Meter value={used} max={allocated} tone={type.is_paid === false ? 'absent' : 'ochre'} />
                </li>
              ))}
              {typeUsage.length === 0 && <p className="text-[0.8125rem] text-muted">No leave types yet.</p>}
            </ul>
          </Panel>
        </div>
      </div>

      <Panel
        title="Balances"
        subtitle="Days available of days allocated, per person and leave type"
        action={
          <label className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <input
              value={balanceSearch}
              onChange={(e) => { setBalanceSearch(e.target.value); setBalancePage(1); }}
              placeholder="Search employee"
              className="h-9 w-full rounded-[7px] border border-line bg-paper/40 pl-8 pr-3 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-ochre/30"
            />
          </label>
        }
      >
        {matrix.length === 0 ? (
          <EmptyState title="No balances">
            Allocate leave days to start tracking balances for {year}.
          </EmptyState>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-separate border-spacing-0">
                <thead>
                  <tr>
                    <th className={ledgerTh}>Employee</th>
                    {activeTypes.map((t) => (
                      <th key={t.id} className={cn(ledgerTh, 'min-w-[110px]')}>{t.name.replace(/ Leave$/, '')}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {matrix.slice((page - 1) * PAGE, page * PAGE).map((row) => (
                    <tr key={row.employee.id} className={ledgerRow}>
                      <td className={ledgerTd}>
                        <div className="flex items-center gap-2.5">
                          <PersonAvatar name={row.employee.name} id={row.employee.id} size={26} />
                          <span className="text-ink">{row.employee.name}</span>
                        </div>
                      </td>
                      {activeTypes.map((t) => {
                        const b = row.cells.get(t.id);
                        if (!b || !b.allocated_days) {
                          return <td key={t.id} className={cn(ledgerTd, 'text-muted')}>—</td>;
                        }
                        const low = b.available_days <= Math.max(1, b.allocated_days * 0.2);
                        return (
                          <td key={t.id} className={ledgerTd}>
                            <p className={cn('font-mono text-[0.8125rem]', low ? 'text-absent' : 'text-ink')}>
                              {b.available_days}
                              <span className="text-muted"> / {b.allocated_days}</span>
                            </p>
                            <div className="mt-1 w-20">
                              <Meter value={b.used_days} max={b.allocated_days} tone={low ? 'absent' : 'ochre'} />
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {pages > 1 && (
              <div className="mt-4 flex items-center justify-between">
                <span className="font-mono text-[0.6875rem] text-muted">
                  {matrix.length} people · page {page} of {pages}
                </span>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" className="rounded-[7px]" disabled={page <= 1} onClick={() => setBalancePage(page - 1)}>
                    Previous
                  </Button>
                  <Button variant="outline" size="sm" className="rounded-[7px]" disabled={page >= pages} onClick={() => setBalancePage(page + 1)}>
                    Next
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </Panel>

      <NewRequestDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        employees={employees}
        leaveTypes={leaveTypes.filter((t) => t.active)}
        balances={balances}
        defaultFormat={dateFormat}
        onCreated={(name) => { setNotice(`Leave request added for ${name}.`); setTab('pending'); reload(); }}
      />

      <AllocateDialog
        open={allocOpen}
        onOpenChange={setAllocOpen}
        employees={employees}
        leaveTypes={leaveTypes.filter((t) => t.active)}
        year={year}
        onDone={(msg) => { setNotice(msg); reload(); }}
      />

      <Dialog open={rejecting !== null} onOpenChange={(o) => !o && setRejecting(null)}>
        <DialogContent className="max-w-md rounded-xl border-line bg-card">
          <DialogHeader>
            <DialogTitle className="font-heading text-xl">Reject this request?</DialogTitle>
            <DialogDescription>
              {rejecting && `${rejecting.employee.name} · ${rejecting.leave_type.name} · ${fmtRange(rejecting)}`}
            </DialogDescription>
          </DialogHeader>
          <label className="mt-2 block">
            <span className={labelCls}>Reason (optional, shown to the employee)</span>
            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              rows={3}
              className="w-full rounded-[7px] border border-line bg-card px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-ochre/30"
              placeholder="e.g. Year-end closing week, please pick other dates"
            />
          </label>
          <DialogFooter>
            <Button variant="outline" className="rounded-[7px]" onClick={() => setRejecting(null)}>Keep pending</Button>
            <Button
              className="rounded-[7px] bg-absent text-white hover:bg-absent/90"
              onClick={() => {
                if (!rejecting) return;
                const r = rejecting;
                setRejecting(null);
                void runAction(r, 'reject', rejectReason.trim() || undefined);
              }}
            >
              Reject request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function NewRequestDialog({
  open,
  onOpenChange,
  employees,
  leaveTypes,
  balances,
  defaultFormat,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  employees: LeaveEmployee[];
  leaveTypes: LeaveType[];
  balances: LeaveBalance[];
  defaultFormat: 'ad' | 'bs';
  onCreated: (employeeName: string) => void;
}) {
  const [fmtOverride, setFmtOverride] = useState<'ad' | 'bs' | null>(null);
  const fmt = fmtOverride ?? defaultFormat;
  const [startSel, setStartSel] = useState<CalendarSelection>(() => getInitialCalendarSelection());
  const [endSel, setEndSel] = useState<CalendarSelection>(() => getInitialCalendarSelection());
  const [form, setForm] = useState({ employee_id: '', leave_type_id: '', leave_duration: 'full' as 'full' | 'am' | 'pm', reason: '' });
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const balance = balances.find(
    (b) => String(b.employee.id) === form.employee_id && String(b.leave_type.id) === form.leave_type_id,
  );
  const type = leaveTypes.find((t) => String(t.id) === form.leave_type_id);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.employee_id || !form.leave_type_id || !startSel[fmt]) return;
    setSubmitting(true);
    setErr(null);
    try {
      await apiClient.leave.submit({
        employee_id: Number(form.employee_id),
        leave_type_id: Number(form.leave_type_id),
        start_date: startSel[fmt],
        end_date: endSel[fmt] || startSel[fmt],
        leave_duration: form.leave_duration,
        reason: form.reason,
      });
      const name = employees.find((x) => String(x.id) === form.employee_id)?.name ?? 'employee';
      setForm({ employee_id: '', leave_type_id: '', leave_duration: 'full', reason: '' });
      onOpenChange(false);
      onCreated(name);
    } catch (error) {
      setErr(errorText(error, 'Failed to create leave request'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl rounded-xl border-line bg-card">
        <DialogHeader>
          <DialogTitle className="font-heading text-xl">New leave request</DialogTitle>
          <DialogDescription>Add leave on someone&apos;s behalf. Weekly offs and holidays inside the range are free.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="mt-2 space-y-4">
          {err && <div className="rounded-[7px] border border-[#D9BFB2] bg-absent-soft px-3 py-2 text-sm text-absent">{err}</div>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label>
              <span className={labelCls}>Employee</span>
              <select required value={form.employee_id} onChange={(e) => setForm({ ...form, employee_id: e.target.value })} className={fieldCls}>
                <option value="">Select employee</option>
                {employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.name}</option>)}
              </select>
            </label>
            <label>
              <span className={labelCls}>Leave type</span>
              <select required value={form.leave_type_id} onChange={(e) => setForm({ ...form, leave_type_id: e.target.value })} className={fieldCls}>
                <option value="">Select type</option>
                {leaveTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
          </div>

          {form.employee_id && form.leave_type_id && (
            <div className="flex items-center justify-between rounded-[7px] border border-line bg-paper/50 px-3 py-2 text-[0.8125rem]">
              <span className="flex items-center gap-2 text-muted">
                {type?.is_paid === false ? <Pill tone="absent">Unpaid · deducted from salary</Pill> : <Pill tone="present">Paid leave</Pill>}
              </span>
              <span className="font-mono text-ink">
                {balance ? <>{balance.available_days} of {balance.allocated_days} days left</> : 'No balance allocated'}
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_1fr_auto]">
            <div>
              <span className={labelCls}>From</span>
              <LeaveDateField placeholder="Start date" selection={startSel} dateFormat={fmt} onSelectionChange={(s) => { setStartSel(s); if (!endSel[fmt] || endSel[fmt] < s[fmt]) setEndSel(s); }} />
            </div>
            <div>
              <span className={labelCls}>To</span>
              <LeaveDateField placeholder="End date" selection={endSel} dateFormat={fmt} onSelectionChange={setEndSel} />
            </div>
            <div>
              <span className={labelCls}>Calendar</span>
              <CalendarToggle value={fmt} onChange={setFmtOverride} />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[180px_1fr]">
            <label>
              <span className={labelCls}>Duration</span>
              <select value={form.leave_duration} onChange={(e) => setForm({ ...form, leave_duration: e.target.value as 'full' | 'am' | 'pm' })} className={fieldCls}>
                <option value="full">Full day</option>
                <option value="am">First half</option>
                <option value="pm">Second half</option>
              </select>
            </label>
            <label>
              <span className={labelCls}>Reason</span>
              <input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className={fieldCls} placeholder="Optional" />
            </label>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" className="rounded-[7px]" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" className="rounded-[7px] bg-ink text-card hover:bg-ink/90" disabled={submitting || !form.employee_id || !form.leave_type_id}>
              {submitting ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Plus className="mr-1.5 h-4 w-4" />}
              Create request
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AllocateDialog({
  open,
  onOpenChange,
  employees,
  leaveTypes,
  year,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  employees: LeaveEmployee[];
  leaveTypes: LeaveType[];
  year: number;
  onDone: (message: string) => void;
}) {
  const [typeId, setTypeId] = useState('');
  const [days, setDays] = useState<number | ''>('');
  const [selected, setSelected] = useState<number[]>([]);
  const [q, setQ] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const filtered = employees.filter(
    (e) => !q.trim() || e.name.toLowerCase().includes(q.toLowerCase()) || e.employee_code.toLowerCase().includes(q.toLowerCase()),
  );
  const type = leaveTypes.find((t) => String(t.id) === typeId);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!typeId || selected.length === 0) return;
    setSaving(true);
    setErr(null);
    try {
      const res = await apiClient.leave.bulkAdjustBalance({
        employee_ids: selected,
        leave_type_id: Number(typeId),
        year,
        allocated_days: Number(days === '' ? type?.default_days ?? 0 : days),
      });
      onOpenChange(false);
      setSelected([]);
      onDone(res?.message || `Allocation updated for ${selected.length} employees.`);
    } catch (error) {
      setErr(errorText(error, 'Failed to allocate'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg rounded-xl border-line bg-card">
        <DialogHeader>
          <DialogTitle className="font-heading text-xl">Allocate leave days</DialogTitle>
          <DialogDescription>Set how many days each selected person gets for {year}. This replaces their current allocation.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="mt-2 space-y-4">
          {err && <div className="rounded-[7px] border border-[#D9BFB2] bg-absent-soft px-3 py-2 text-sm text-absent">{err}</div>}
          <div className="grid grid-cols-[1fr_120px] gap-4">
            <label>
              <span className={labelCls}>Leave type</span>
              <select required value={typeId} onChange={(e) => setTypeId(e.target.value)} className={fieldCls}>
                <option value="">Select type</option>
                {leaveTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
            <label>
              <span className={labelCls}>Days</span>
              <input
                type="number"
                step="0.5"
                min={0}
                value={days}
                placeholder={type?.default_days != null ? String(type.default_days) : '0'}
                onChange={(e) => setDays(e.target.value === '' ? '' : Number(e.target.value))}
                className={cn(fieldCls, 'font-mono')}
              />
            </label>
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className={cn(labelCls, 'mb-0')}>People · {selected.length} selected</span>
              <div className="flex gap-3 font-mono text-[0.6875rem]">
                <button type="button" className="text-ochre hover:underline" onClick={() => setSelected(filtered.map((x) => x.id))}>Select all</button>
                {selected.length > 0 && <button type="button" className="text-muted hover:text-ink" onClick={() => setSelected([])}>Clear</button>}
              </div>
            </div>
            <label className="relative block">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" className={cn(fieldCls, 'pl-8')} />
            </label>
            <div className="mt-2 max-h-56 overflow-y-auto rounded-[7px] border border-line">
              {filtered.map((emp) => (
                <label key={emp.id} className="flex cursor-pointer items-center gap-2.5 border-b border-line px-3 py-2 last:border-0 hover:bg-paper/60">
                  <input
                    type="checkbox"
                    checked={selected.includes(emp.id)}
                    onChange={() => setSelected((s) => (s.includes(emp.id) ? s.filter((x) => x !== emp.id) : [...s, emp.id]))}
                    className="size-3.5 accent-[var(--ochre)]"
                  />
                  <PersonAvatar name={emp.name} id={emp.id} size={22} />
                  <span className="text-sm text-ink">{emp.name}</span>
                  <span className="ml-auto font-mono text-[0.6875rem] text-muted">{emp.employee_code}</span>
                </label>
              ))}
              {filtered.length === 0 && <p className="px-3 py-4 text-center text-sm text-muted">No matches</p>}
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" className="rounded-[7px]" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" className="rounded-[7px] bg-ink text-card hover:bg-ink/90" disabled={saving || !typeId || selected.length === 0}>
              {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Check className="mr-1.5 h-4 w-4" />}
              Allocate to {selected.length || 0}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
