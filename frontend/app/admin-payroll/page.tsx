'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpRight,
  Banknote,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  MinusCircle,
  Search,
  Send,
  Undo2,
  Wallet,
} from 'lucide-react';
import { apiClient, type PayrollPreview, type PayrollPreviewRow } from '@/lib/api-client';
import { useAuth } from '@/lib/hooks/useAuth';
import { useFilters } from '@/hooks/useFilters';
import { useDateFormatPreference } from '@/hooks/use-date-format';
import { adToBS } from '@/lib/date-utils';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  CalendarToggle,
  EmptyState,
  LineTabs,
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

const BS_MONTHS = [
  'Baishakh', 'Jestha', 'Ashadh', 'Shrawan', 'Bhadra', 'Ashwin',
  'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra',
];
const AD_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

type BalanceRow = {
  id: number;
  name: string;
  employee_code: string;
  due: number;
  salary_type: string;
  hourly_rate: number | null;
  monthly_salary: number | null;
  branch?: { id: number; name: string } | null;
  department?: { id: number; name: string } | null;
};

type RunFilter = 'all' | 'ready' | 'posted' | 'missing_salary' | 'auto';

const STATUS_PILL: Record<PayrollPreviewRow['status'], { tone: 'present' | 'ochre' | 'absent' | 'muted'; label: string }> = {
  ready: { tone: 'ochre', label: 'Ready' },
  posted: { tone: 'present', label: 'Posted' },
  missing_salary: { tone: 'absent', label: 'No salary set' },
  auto: { tone: 'muted', label: 'Daily · auto' },
};

const salaryTypeLabel = (t: string) =>
  t === 'hourly' ? 'Hourly' : t === 'daily_by_presence' ? 'By presence' : 'Monthly';

function currentPeriod(fmt: 'ad' | 'bs') {
  const now = new Date();
  if (fmt === 'bs') {
    const bs = adToBS(now);
    return { year: bs.year, month: bs.month };
  }
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

export default function AdminPayrollPage() {
  const { isAuthenticated, loading: authLoading, user } = useAuth();
  const router = useRouter();
  const { selectedBranchId, selectedDepartmentId } = useFilters();
  const { dateFormat: enterpriseFormat, loading: formatLoading, updatePreference } = useDateFormatPreference();

  const [fmtOverride, setFmtOverride] = useState<'ad' | 'bs' | null>(null);
  const fmt = fmtOverride ?? enterpriseFormat ?? 'ad';
  const [periodOverride, setPeriodOverride] = useState<{ year: number; month: number } | null>(null);
  const period = periodOverride ?? currentPeriod(fmt);

  const [tab, setTab] = useState<'run' | 'balances'>('run');
  const [preview, setPreview] = useState<PayrollPreview | null>(null);
  const [balances, setBalances] = useState<BalanceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'present' | 'absent'; text: string } | null>(null);

  const [runFilter, setRunFilter] = useState<RunFilter>('all');
  const [balanceFilter, setBalanceFilter] = useState<'all' | 'owed' | 'overpaid'>('all');
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<number | null>(null);
  // 'post' = bulk: only people not yet posted (or one person when employeeId is set);
  // 'repost' = bulk re-post of everyone in the current filter.
  const [confirm, setConfirm] = useState<{ employeeId?: number; action: 'post' | 'repost' | 'unpost' } | null>(null);
  const [posting, setPosting] = useState(false);

  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated) router.push('/login');
    else if (!user?.is_admin) router.push('/employee-dashboard');
  }, [authLoading, isAuthenticated, user, router]);

  const [reloadKey, setReloadKey] = useState(0);
  const ready = isAuthenticated && Boolean(user?.is_admin) && !formatLoading;

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    (async () => {
    try {
      const [prev, emps] = await Promise.all([
        apiClient.transactions.previewMonthlySalary({
          year: period.year,
          month: period.month,
          dateFormat: fmt,
          branchId: selectedBranchId,
          departmentId: selectedDepartmentId,
        }),
        apiClient.employees.listAllWithFilters(selectedBranchId, selectedDepartmentId),
      ]);
      if (cancelled) return;
      setPreview(prev);
      type ApiEmployee = Omit<BalanceRow, 'due' | 'salary_type'> & { due?: number | null; salary_type?: string };
      const list: ApiEmployee[] = Array.isArray(emps?.results) ? emps.results : [];
      setBalances(
        list.map((e) => ({
          id: e.id,
          name: e.name,
          employee_code: e.employee_code,
          due: e.due ?? 0,
          salary_type: e.salary_type ?? 'fixed_monthly',
          hourly_rate: e.hourly_rate ?? null,
          monthly_salary: e.monthly_salary ?? null,
          branch: e.branch ?? null,
          department: e.department ?? null,
        })),
      );
      setError(null);
    } catch (err) {
      if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load payroll');
    } finally {
      if (!cancelled) setLoading(false);
    }
    })();
    return () => { cancelled = true; };
  }, [ready, period.year, period.month, fmt, selectedBranchId, selectedDepartmentId, reloadKey]);
  const load = () => setReloadKey((k) => k + 1);

  const changeFormat = (next: 'ad' | 'bs') => {
    setFmtOverride(next);
    setPeriodOverride(null);
    localStorage.setItem('dateFormatPreference', next);
    void updatePreference(next);
  };

  const unpost = async () => {
    if (!confirm) return;
    setPosting(true);
    try {
      const res = await apiClient.transactions.unpostMonthlySalary({
        year: period.year,
        month: period.month,
        date_format: fmt,
        ...(confirm.employeeId
          ? { employee_id: confirm.employeeId }
          : { branch_id: selectedBranchId || null, department_id: selectedDepartmentId || null }),
      });
      const n = res.unposted_employees;
      setNotice({
        tone: 'present',
        text: n
          ? `Undid ${preview?.label ?? periodName} posting for ${n} employee${n === 1 ? '' : 's'}: removed ${res.removed_transactions} ledger entr${res.removed_transactions === 1 ? 'y' : 'ies'} (${npr(res.reversed_amount, { decimals: true })}) and restored their balances.`
          : 'Nothing was posted for this month, so there was nothing to undo.',
      });
      setConfirm(null);
      load();
    } catch (err) {
      setNotice({ tone: 'absent', text: err instanceof Error ? err.message : 'Failed to undo posting' });
      setConfirm(null);
    } finally {
      setPosting(false);
    }
  };

  const post = async () => {
    if (!confirm) return;
    setPosting(true);
    try {
      const res = await apiClient.transactions.postMonthlySalary({
        year: period.year,
        month: period.month,
        date_format: fmt,
        ...(confirm.employeeId
          ? { employee_id: confirm.employeeId }
          : {
              branch_id: selectedBranchId || null,
              department_id: selectedDepartmentId || null,
              only_unposted: confirm.action === 'post',
            }),
      });
      const n = res?.processed_employees ?? 0;
      const ded = res?.total_deduction ?? 0;
      const skipped = res?.skipped_already_posted ?? 0;
      setNotice({
        tone: 'present',
        text:
          `Posted ${preview?.label ?? ''} salary for ${n} employee${n === 1 ? '' : 's'}` +
          `${ded > 0 ? `, with ${npr(ded)} in deductions` : ''}.` +
          (skipped > 0 ? ` ${skipped} already posted ${skipped === 1 ? 'was' : 'were'} left unchanged.` : ''),
      });
      setConfirm(null);
      load();
    } catch (err) {
      setNotice({ tone: 'absent', text: err instanceof Error ? err.message : 'Failed to post salaries' });
      setConfirm(null);
    } finally {
      setPosting(false);
    }
  };

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (preview?.rows ?? []).filter(
      (r) =>
        (runFilter === 'all' || r.status === runFilter) &&
        (!q || r.employee_name.toLowerCase().includes(q) || r.employee_code.toLowerCase().includes(q) ||
          (r.department ?? '').toLowerCase().includes(q)),
    );
  }, [preview, runFilter, search]);

  const balanceRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return balances
      .filter((b) => balanceFilter === 'all' || (balanceFilter === 'owed' ? b.due > 0 : b.due < 0))
      .filter((b) => !q || b.name.toLowerCase().includes(q) || b.employee_code.toLowerCase().includes(q))
      .sort((a, b) => b.due - a.due);
  }, [balances, balanceFilter, search]);

  const totals = preview?.totals;
  const outstanding = balances.reduce((s, b) => s + (b.due || 0), 0);
  const owedCount = balances.filter((b) => b.due > 0).length;
  const overpaidCount = balances.filter((b) => b.due < 0).length;
  const countBy = (s: RunFilter) => (preview?.rows ?? []).filter((r) => s === 'all' || r.status === s).length;
  const monthNames = fmt === 'bs' ? BS_MONTHS : AD_MONTHS;
  const periodName = `${monthNames[period.month - 1]} ${period.year}${fmt === 'bs' ? ' BS' : ''}`;
  const upcoming = Math.max(0, ...(preview?.rows ?? []).map((r) => r.upcoming_days ?? 0));
  const confirmRow = confirm?.employeeId ? preview?.rows.find((r) => r.employee_id === confirm.employeeId) : null;
  // Who a bulk action covers: 'post' = not yet posted; 'repost' = everyone with a salary.
  const bulkRows = (preview?.rows ?? []).filter((r) =>
    confirm?.action === 'post' ? r.status === 'ready' : r.status === 'ready' || r.status === 'posted',
  );
  const bulkSum = (pick: (r: PayrollPreviewRow) => number | undefined) =>
    bulkRows.reduce((sum, r) => sum + (pick(r) ?? 0), 0);

  if (authLoading || (loading && !preview)) {
    return (
      <div className="flex-1 px-4 sm:px-6 lg:px-10 py-7 w-full space-y-6">
        <Skeleton className="h-12 w-64" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-36 w-full" />)}
        </div>
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  return (
    <div className="flex-1 px-4 sm:px-6 lg:px-10 py-7 w-full">
      <PageHeader
        title="Payroll"
        eyebrow={
          <>
            Pay run — {periodName}
            {preview && <> · {preview.period_start} → {preview.period_end}</>}
            {upcoming > 0 && <span className="text-ochre"> · In progress, {upcoming} working days to go</span>}
          </>
        }
        actions={
          <>
            <select
              aria-label="Month"
              value={period.month}
              onChange={(e) => setPeriodOverride({ year: period.year, month: Number(e.target.value) })}
              className="h-9 rounded-[7px] border border-line bg-card px-2.5 text-sm text-ink"
            >
              {monthNames.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
            <select
              aria-label="Year"
              value={period.year}
              onChange={(e) => setPeriodOverride({ year: Number(e.target.value), month: period.month })}
              className="h-9 rounded-[7px] border border-line bg-card px-2.5 text-sm text-ink font-mono"
            >
              {Array.from({ length: 5 }, (_, i) => currentPeriod(fmt).year - 3 + i).map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
            <CalendarToggle value={fmt} onChange={changeFormat} />
            {(totals?.posted ?? 0) > 0 && (
              <Button
                variant="outline"
                className="h-9 rounded-[7px] px-4"
                onClick={() => setConfirm({ action: 'unpost' })}
              >
                <Undo2 className="mr-1.5 h-4 w-4" />
                Undo posting
              </Button>
            )}
            {(totals?.posted ?? 0) > 0 && (
              <Button
                variant="outline"
                className="h-9 rounded-[7px] px-4"
                onClick={() => setConfirm({ action: 'repost' })}
                title="Recalculate and replace the entries of everyone already posted in this view"
              >
                <Send className="mr-1.5 h-4 w-4" />
                Re-post all
              </Button>
            )}
            <Button
              className="h-9 rounded-[7px] bg-ink px-4 text-card hover:bg-ink/90"
              onClick={() => setConfirm({ action: 'post' })}
              disabled={!totals || totals.ready === 0}
              title="Posts only the people not yet posted; anyone already posted is left as is"
            >
              <Send className="mr-1.5 h-4 w-4" />
              {totals && totals.ready === 0 && totals.posted > 0 ? 'All posted' : `Post salaries (${totals?.ready ?? 0})`}
            </Button>
          </>
        }
      />

      {error && (
        <div className="mb-6 rounded-xl border border-[#D9BFB2] bg-absent-soft px-4 py-3 text-sm text-absent">{error}</div>
      )}
      {notice && (
        <div
          className={cn(
            'mb-6 flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm',
            notice.tone === 'present' ? 'border-present/30 bg-present-soft text-present' : 'border-[#D9BFB2] bg-absent-soft text-absent',
          )}
        >
          <span className="flex items-center gap-2">
            {notice.tone === 'present' ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
            {notice.text}
          </span>
          <button onClick={() => setNotice(null)} className="font-mono text-xs opacity-70 hover:opacity-100">Dismiss</button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-9">
        <Ticket
          compact
          label="Gross salaries"
          value={npr(totals?.gross)}
          meta={`${(totals?.ready ?? 0) + (totals?.posted ?? 0)} salaried staff this month`}
          foot="NO. 001 — GROSS"
          icon={<Banknote className="size-[15px]" />}
          iconBg="#EEF0F3"
          iconColor="var(--ink)"
        />
        <Ticket
          compact
          label="Absence deductions"
          value={npr(totals?.deductions)}
          meta="Absent working days × per-day rate"
          foot="NO. 002 — DEDUCTIONS"
          icon={<MinusCircle className="size-[15px]" />}
          iconBg="var(--absent-soft)"
          iconColor="var(--absent)"
          valueColor="text-absent"
        />
        <Ticket
          compact
          label="Net payable"
          value={npr(totals?.net)}
          meta={totals?.hourly_earned ? `+ ${npr(totals.hourly_earned)} earned by hourly staff` : 'After deductions'}
          foot="NO. 003 — NET PAY"
          icon={<Wallet className="size-[15px]" />}
          iconBg="var(--present-soft)"
          iconColor="var(--present)"
          valueColor="text-present"
        />
        <Ticket
          compact
          flag={overpaidCount > 0}
          label="Outstanding balance"
          value={npr(outstanding)}
          meta={`${owedCount} owed${overpaidCount ? ` · ${overpaidCount} overpaid` : ''}`}
          foot="NO. 004 — LEDGER DUE"
          icon={<ArrowUpRight className="size-[15px]" />}
          iconBg="var(--ochre-soft)"
          iconColor="var(--ochre)"
          onClick={() => setTab('balances')}
        />
      </div>

      <Panel
        title={tab === 'run' ? `${periodName} pay run` : 'Employee balances'}
        subtitle={
          tab === 'run'
            ? 'Review every salary before posting. Nothing is saved until you post, and re-posting a month replaces its earlier entries.'
            : 'Running balance per employee: salaries posted minus payments made.'
        }
        action={
          <label className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, code, department"
              className="h-9 w-full rounded-[7px] border border-line bg-paper/40 pl-8 pr-3 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-ochre/30"
            />
          </label>
        }
      >
        <LineTabs
          value={tab}
          onChange={(v) => { setTab(v); setExpanded(null); }}
          tabs={[
            { value: 'run', label: 'Pay run', count: preview?.rows.length ?? 0 },
            { value: 'balances', label: 'Balances', count: balances.length },
          ]}
        />

        {tab === 'run' ? (
          <>
            <div className="flex flex-wrap gap-1.5 pt-4">
              {([
                ['all', 'All'],
                ['ready', 'Ready'],
                ['posted', 'Posted'],
                ['missing_salary', 'No salary set'],
                ['auto', 'Hourly'],
              ] as [RunFilter, string][]).map(([v, label]) => (
                <button
                  key={v}
                  onClick={() => setRunFilter(v)}
                  className={cn(
                    'h-7 rounded-full border px-3 text-xs transition-colors',
                    runFilter === v ? 'border-ink bg-ink text-card' : 'border-line bg-card text-muted hover:text-ink',
                  )}
                >
                  {label} <span className="ml-0.5 font-mono opacity-70">{countBy(v)}</span>
                </button>
              ))}
            </div>

            {rows.length === 0 ? (
              <EmptyState icon={<Wallet className="h-10 w-10" />} title="Nobody here">
                {search ? 'Try a different search.' : 'No employees match this filter.'}
              </EmptyState>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full border-separate border-spacing-0">
                  <thead>
                    <tr>
                      <th className={cn(ledgerTh, 'w-6 px-1')} />
                      <th className={ledgerTh}>Employee</th>
                      <th className={ledgerTh}>Type</th>
                      <th className={cn(ledgerTh, 'text-right')}>Working</th>
                      <th className={cn(ledgerTh, 'text-right')}>Present</th>
                      <th className={cn(ledgerTh, 'text-right')}>Leave</th>
                      <th className={cn(ledgerTh, 'text-right')}>Absent</th>
                      <th className={cn(ledgerTh, 'text-right')}>Deduction</th>
                      <th className={cn(ledgerTh, 'text-right')}>Net pay</th>
                      <th className={ledgerTh}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const open = expanded === r.employee_id;
                      const hourly = r.salary_type === 'hourly';
                      return (
                        <Fragment key={r.employee_id}>
                          <tr
                            className={cn(ledgerRow, 'cursor-pointer hover:bg-ochre-soft/40')}
                            onClick={() => setExpanded(open ? null : r.employee_id)}
                          >
                            <td className={cn(ledgerTd, 'px-1 text-muted')}>
                              {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                            </td>
                            <td className={ledgerTd}>
                              <div className="flex items-center gap-2.5">
                                <PersonAvatar name={r.employee_name} id={r.employee_id} />
                                <div className="min-w-0">
                                  <p className="truncate font-medium text-ink">{r.employee_name}</p>
                                  <p className="truncate font-mono text-[0.6875rem] text-muted">
                                    {r.employee_code}{r.department ? ` · ${r.department}` : ''}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className={cn(ledgerTd, 'text-muted text-xs')}>{salaryTypeLabel(r.salary_type)}</td>
                            <td className={cn(ledgerTd, 'text-right font-mono')}>{r.working_days}</td>
                            <td className={cn(ledgerTd, 'text-right font-mono text-present')}>{r.present_days}</td>
                            <td className={cn(ledgerTd, 'text-right font-mono')}>{hourly ? '—' : r.paid_leave_days}</td>
                            <td className={cn(ledgerTd, 'text-right font-mono', r.absent_days ? 'text-absent' : 'text-muted')}>
                              {hourly ? '—' : r.absent_days}
                              {!hourly && (r.upcoming_days ?? 0) > 0 && (
                                <span className="block text-[0.625rem] text-muted" title="Working days still to come this month">
                                  +{r.upcoming_days} to go
                                </span>
                              )}
                            </td>
                            <td className={cn(ledgerTd, 'text-right font-mono text-absent')}>
                              {hourly || !r.deduction ? <span className="text-muted">—</span> : npr(-r.deduction, { decimals: true })}
                            </td>
                            <td className={cn(ledgerTd, 'text-right font-mono font-semibold text-ink')}>
                              {r.status === 'missing_salary' ? <span className="text-muted">—</span> : npr(r.net, { decimals: true })}
                            </td>
                            <td className={ledgerTd}>
                              <Pill tone={STATUS_PILL[r.status].tone}>{STATUS_PILL[r.status].label}</Pill>
                            </td>
                          </tr>
                          {open && (
                            <tr>
                              <td colSpan={10} className="whitespace-normal border-b border-line bg-paper/50 px-4 py-4">
                                <Breakdown
                                  row={r}
                                  periodName={periodName}
                                  onPostOne={() => setConfirm({ employeeId: r.employee_id, action: 'post' })}
                                  onUnpostOne={() => setConfirm({ employeeId: r.employee_id, action: 'unpost' })}
                                />
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                  {runFilter === 'all' && !search && totals && (
                    <tfoot>
                      <tr>
                        <td colSpan={7} className="border-t-2 border-line px-3 py-3 font-mono text-[0.6875rem] uppercase tracking-[0.1em] text-muted">
                          Salaried total
                        </td>
                        <td className="border-t-2 border-line px-3 py-3 text-right font-mono text-[0.84375rem] text-absent">
                          {npr(-totals.deductions, { decimals: true })}
                        </td>
                        <td className="border-t-2 border-line px-3 py-3 text-right font-mono text-[0.84375rem] font-semibold text-ink">
                          {npr(totals.net, { decimals: true })}
                        </td>
                        <td className="border-t-2 border-line" />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="flex flex-wrap gap-1.5 pt-4">
              {([
                ['all', 'All', balances.length],
                ['owed', 'Owed', owedCount],
                ['overpaid', 'Overpaid', overpaidCount],
              ] as ['all' | 'owed' | 'overpaid', string, number][]).map(([v, label, n]) => (
                <button
                  key={v}
                  onClick={() => setBalanceFilter(v)}
                  className={cn(
                    'h-7 rounded-full border px-3 text-xs transition-colors',
                    balanceFilter === v ? 'border-ink bg-ink text-card' : 'border-line bg-card text-muted hover:text-ink',
                  )}
                >
                  {label} <span className="ml-0.5 font-mono opacity-70">{n}</span>
                </button>
              ))}
            </div>
            {balanceRows.length === 0 ? (
              <EmptyState icon={<Wallet className="h-10 w-10" />} title="No balances">
                Nothing matches this filter.
              </EmptyState>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full border-separate border-spacing-0">
                  <thead>
                    <tr>
                      <th className={ledgerTh}>Employee</th>
                      <th className={ledgerTh}>Branch</th>
                      <th className={ledgerTh}>Department</th>
                      <th className={ledgerTh}>Type</th>
                      <th className={cn(ledgerTh, 'text-right')}>Rate</th>
                      <th className={cn(ledgerTh, 'text-right')}>Balance due</th>
                      <th className={ledgerTh} />
                    </tr>
                  </thead>
                  <tbody>
                    {balanceRows.map((b) => (
                      <tr key={b.id} className={ledgerRow}>
                        <td className={ledgerTd}>
                          <Link href={`/staff/${b.id}`} className="flex items-center gap-2.5 hover:underline">
                            <PersonAvatar name={b.name} id={b.id} />
                            <div>
                              <p className="font-medium text-ink">{b.name}</p>
                              <p className="font-mono text-[0.6875rem] text-muted">{b.employee_code}</p>
                            </div>
                          </Link>
                        </td>
                        <td className={cn(ledgerTd, 'text-muted')}>{b.branch?.name ?? '—'}</td>
                        <td className={cn(ledgerTd, 'text-muted')}>{b.department?.name ?? '—'}</td>
                        <td className={cn(ledgerTd, 'text-xs text-muted')}>{salaryTypeLabel(b.salary_type)}</td>
                        <td className={cn(ledgerTd, 'text-right font-mono')}>
                          {b.salary_type === 'hourly'
                            ? b.hourly_rate != null ? `${npr(b.hourly_rate)}/hr` : '—'
                            : b.monthly_salary != null ? `${npr(b.monthly_salary)}/mo` : <span className="text-absent">Not set</span>}
                        </td>
                        <td
                          className={cn(
                            ledgerTd,
                            'text-right font-mono font-semibold',
                            b.due > 0 ? 'text-present' : b.due < 0 ? 'text-absent' : 'text-muted',
                          )}
                        >
                          {npr(b.due, { decimals: true })}
                        </td>
                        <td className={cn(ledgerTd, 'text-right')}>
                          <Link
                            href={`/transactions?employee=${b.id}`}
                            className="font-mono text-[0.6875rem] text-ochre hover:underline whitespace-nowrap"
                          >
                            Ledger →
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Panel>

      <Dialog open={confirm !== null} onOpenChange={(o) => !o && !posting && setConfirm(null)}>
        <DialogContent className="max-w-md rounded-xl border-line bg-card">
          {confirm?.action === 'unpost' ? (
            <>
              <DialogHeader>
                <DialogTitle className="font-heading text-xl">
                  {confirmRow ? `Undo ${confirmRow.employee_name}'s ${periodName} salary?` : `Undo ${periodName} posting?`}
                </DialogTitle>
                <DialogDescription>
                  {confirmRow
                    ? 'This removes the salary and absence deduction posted to their ledger for this month and restores their balance.'
                    : `This removes the salary and absence deduction entries posted for ${periodName} from the ledger of ${totals?.posted ?? 0} employee${totals?.posted === 1 ? '' : 's'} and restores their balances.`}
                  {' '}Payments, manual entries and hourly staff&apos;s daily pay are not touched. You can post the month again at any time.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" className="rounded-[7px]" onClick={() => setConfirm(null)} disabled={posting}>
                  Cancel
                </Button>
                <Button variant="destructive" className="rounded-[7px]" onClick={unpost} disabled={posting}>
                  {posting ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Undo2 className="mr-1.5 h-4 w-4" />}
                  {posting ? 'Undoing…' : 'Undo posting'}
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle className="font-heading text-xl">
                  {confirmRow
                    ? `${confirmRow.status === 'posted' ? 'Re-post' : 'Post'} ${confirmRow.employee_name}'s salary?`
                    : confirm?.action === 'repost'
                      ? `Re-post ${periodName} for everyone?`
                      : `Post ${periodName} salaries?`}
                </DialogTitle>
                <DialogDescription>
                  {confirmRow
                    ? confirmRow.status === 'posted'
                      ? 'Their earlier salary and deduction entries for this month are replaced with these figures (same posting date). Nobody else is touched.'
                      : 'This adds the salary and any deduction to their ledger. Nobody else is touched.'
                    : confirm?.action === 'repost'
                      ? `Recalculates and replaces this month's entries for all ${bulkRows.length} salaried employee${bulkRows.length === 1 ? '' : 's'} in this view, using their current salary, settings and attendance. To fix one person, use Re-post on their row instead.`
                      : `Posts ${bulkRows.length} employee${bulkRows.length === 1 ? '' : 's'} not yet posted${(totals?.posted ?? 0) > 0 ? `; the ${totals?.posted} already posted are left exactly as they are` : ''}.`}
                  {' '}You can undo a posting later.
                </DialogDescription>
              </DialogHeader>
              <dl className="mt-2 divide-y divide-line rounded-lg border border-line text-sm">
                {[
                  ['Gross', npr(confirmRow ? confirmRow.monthly_salary : bulkSum((r) => r.monthly_salary), { decimals: true }), 'text-ink'],
                  ['Deductions', npr(-(confirmRow ? confirmRow.deduction ?? 0 : bulkSum((r) => r.deduction)), { decimals: true }), 'text-absent'],
                  ['Net to ledger', npr(confirmRow ? confirmRow.net : bulkSum((r) => r.net), { decimals: true }), 'text-present font-semibold'],
                ].map(([k, v, cls]) => (
                  <div key={k} className="flex justify-between px-3 py-2.5">
                    <dt className="text-muted">{k}</dt>
                    <dd className={cn('font-mono', cls)}>{v}</dd>
                  </div>
                ))}
              </dl>
              {!confirmRow && (totals?.missing_salary ?? 0) > 0 && (
                <p className="mt-3 flex items-start gap-2 text-xs text-absent">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {totals!.missing_salary} salaried employee{totals!.missing_salary === 1 ? ' has' : 's have'} no monthly salary set and will be skipped.
                </p>
              )}
              <DialogFooter>
                <Button variant="outline" className="rounded-[7px]" onClick={() => setConfirm(null)} disabled={posting}>
                  Cancel
                </Button>
                <Button className="rounded-[7px] bg-ink text-card hover:bg-ink/90" onClick={post} disabled={posting}>
                  {posting ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Send className="mr-1.5 h-4 w-4" />}
                  {posting ? 'Posting…' : 'Post to ledger'}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Breakdown({
  row,
  periodName,
  onPostOne,
  onUnpostOne,
}: {
  row: PayrollPreviewRow;
  periodName: string;
  onPostOne: () => void;
  onUnpostOne: () => void;
}) {
  const line = (label: string, hint: string | null, value: string, cls = 'text-ink') => (
    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
      <div>
        <p className="text-[0.8125rem] text-ink">{label}</p>
        {hint && <p className="font-mono text-[0.6875rem] text-muted">{hint}</p>}
      </div>
      <span className={cn('font-mono text-[0.8125rem] whitespace-nowrap', cls)}>{value}</span>
    </div>
  );

  if (row.salary_type === 'hourly') {
    return (
      <div className="grid gap-4 md:grid-cols-[1fr_auto] md:items-start">
        <div className="divide-y divide-line rounded-lg border border-line bg-card">
          {line('Hourly rate', 'Paid per day from check-in to check-out', row.hourly_rate != null ? `${npr(row.hourly_rate)}/hr` : 'Not set')}
          {line('Overtime rate', 'Used for work on weekly offs and holidays', row.overtime_rate != null ? `${npr(row.overtime_rate)}/hr` : 'Same as hourly')}
          {line('Days worked', `${row.present_days} of ${row.working_days} working days`, String(row.present_days))}
          {line(`Earned in ${periodName}`, 'Already posted to the ledger each day', npr(row.earned, { decimals: true }), 'text-present font-semibold')}
        </div>
        <p className="max-w-xs text-xs text-muted">
          Hourly staff don&apos;t need a monthly run. Each finished day is posted automatically when they check out.
        </p>
      </div>
    );
  }

  if (row.status === 'missing_salary') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#D9BFB2] bg-absent-soft px-4 py-3 text-sm text-absent">
        <span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4" /> No monthly salary is set, so this person is skipped.</span>
        <Link href={`/staff/${row.employee_id}`} className="font-mono text-xs underline">Set salary →</Link>
      </div>
    );
  }

  const offDays = row.working_days;
  const hourlyMode = row.deduction_method === 'hourly_rate';
  const hm = (minutes: number) => `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
  const shortDays = row.short_days ?? [];
  const incomplete = row.incomplete_days ?? [];
  return (
    <div className="grid gap-4 md:grid-cols-[1fr_220px] md:items-start">
      <div className="divide-y divide-line rounded-lg border border-line bg-card">
        {line('Monthly salary', null, npr(row.monthly_salary, { decimals: true }))}
        {hourlyMode ? (
          <>
            {line(
              'Per-day rate',
              `${npr(row.monthly_salary)} ÷ ${row.working_days_basis} working days (${row.working_days_basis_mode === 'manual' ? 'entered' : 'auto'})`,
              npr(row.per_day_rate, { decimals: true }),
              'text-muted',
            )}
            {line(
              'Per-hour rate',
              `${npr(row.per_day_rate, { decimals: true })} ÷ ${(row.shift_minutes ?? 0) / 60}h shift`,
              npr(row.per_hour_rate, { decimals: true }),
              'text-muted',
            )}
            {line(
              'Absence deduction',
              `${row.absent_days} absent day${row.absent_days === 1 ? '' : 's'} × ${npr(row.per_day_rate, { decimals: true })}`,
              npr(-(row.absence_deduction ?? 0), { decimals: true }),
              'text-absent',
            )}
            {line(
              'Short hours this month',
              `added up over ${shortDays.length} day${shortDays.length === 1 ? '' : 's'}`,
              hm(row.short_minutes ?? 0),
              'text-muted',
            )}
            {line(
              'Grace',
              row.grace_mode === 'custom' ? 'set on staff page' : 'default: one day’s shift',
              `−${hm(row.grace_minutes ?? 0)}`,
              'text-muted',
            )}
            {line(
              'Short hours deduction',
              (row.charged_short_minutes ?? 0) > 0
                ? `${hm(row.charged_short_minutes ?? 0)} beyond grace × ${npr(row.per_hour_rate, { decimals: true })}/hr`
                : 'within grace, not deducted',
              npr(-(row.shortfall_deduction ?? 0), { decimals: true }),
              'text-absent',
            )}
            {row.capped && line('Capped', 'Deductions can’t exceed the monthly salary', npr(-(row.deduction ?? 0), { decimals: true }), 'text-absent')}
          </>
        ) : (
          <>
            {line('Per-day rate', `${npr(row.monthly_salary)} ÷ ${offDays} working days`, npr(row.per_day_rate, { decimals: true }), 'text-muted')}
            {line(
              'Absence deduction',
              `${row.absent_days} absent day${row.absent_days === 1 ? '' : 's'} × ${npr(row.per_day_rate, { decimals: true })}`,
              row.deduction ? npr(-(row.deduction ?? 0), { decimals: true }) : npr(0, { decimals: true }),
              'text-absent',
            )}
          </>
        )}
        <div className="flex items-center justify-between bg-paper/60 px-4 py-3">
          <span className="font-semibold text-ink">Net pay</span>
          <span className="font-mono text-base font-semibold text-ink">{npr(row.net, { decimals: true })}</span>
        </div>
      </div>
      <div className="space-y-3 text-xs text-muted">
        <p>
          <span className="font-mono text-present">{row.present_days}</span> present ·{' '}
          <span className="font-mono">{row.paid_leave_days}</span> paid leave (counted as present) ·{' '}
          <span className="font-mono text-absent">{row.absent_days}</span> absent
        </p>
        {(row.upcoming_days ?? 0) > 0 && (
          <p className="text-ochre">
            {row.upcoming_days} working day{row.upcoming_days === 1 ? ' is' : 's are'} still to come. They aren&apos;t counted as absences yet.
          </p>
        )}
        <p>Weekly offs and holidays are not working days, so they never cause a deduction.</p>
        {hourlyMode && shortDays.length > 0 && (
          <div>
            <p className="font-medium text-ink">Short days</p>
            <ul className="mt-1 space-y-0.5 font-mono">
              {shortDays.map((d) => (
                <li key={d.date} className="flex justify-between gap-2">
                  <span>{d.date}</span>
                  <span className="text-absent">−{hm(d.short_minutes)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {hourlyMode && incomplete.length > 0 && (
          <p className="text-ochre">
            {incomplete.length} day{incomplete.length === 1 ? '' : 's'} with a check-in but no check-out {incomplete.length === 1 ? 'was' : 'were'} not
            deducted: {incomplete.join(', ')}. Add the missing punch from Daily Attendance if needed.
          </p>
        )}
        <div className="flex flex-col gap-2">
          <Button variant="outline" size="sm" className="rounded-[7px] justify-start" onClick={onPostOne}>
            <Send className="mr-1.5 h-3.5 w-3.5" /> {row.status === 'posted' ? 'Re-post' : 'Post'} for this person
          </Button>
          {row.status === 'posted' && (
            <Button variant="outline" size="sm" className="rounded-[7px] justify-start text-absent" onClick={onUnpostOne}>
              <Undo2 className="mr-1.5 h-3.5 w-3.5" /> Undo posting for this person
            </Button>
          )}
          <Link href={`/staff/${row.employee_id}`} className="font-mono text-[0.6875rem] text-ochre hover:underline">
            Open profile →
          </Link>
        </div>
      </div>
    </div>
  );
}
