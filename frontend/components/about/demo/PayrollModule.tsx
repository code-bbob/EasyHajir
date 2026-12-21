'use client';

import { Fragment, useState } from 'react';
import {
  AlertTriangle, ArrowUpRight, Banknote, CheckCircle2, ChevronDown, ChevronRight, Minus, MinusCircle, Plus, Search, Send, Wallet,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState, LineTabs, PageHeader, Panel, PersonAvatar, Pill, Ticket, ledgerRow, ledgerTd, ledgerTh, npr } from '@/components/ledger';
import { cn } from '@/lib/utils';
import { useDemo } from './context';
import {
  BRANCHES, BS_MONTHS, DEMO_DAY, DEMO_MONTH, DEPTS, computePay, dayDate, dueFor, isoBS, monthDays,
  type Employee, type Pay, type Txn,
} from './data';

type Tab = 'run' | 'balances';
type RunFilter = 'all' | 'ready' | 'posted' | 'auto';
type Status = 'ready' | 'posted' | 'auto';
const STATUS_PILL: Record<Status, { tone: 'ochre' | 'present' | 'muted'; label: string }> = {
  ready: { tone: 'ochre', label: 'Ready' },
  posted: { tone: 'present', label: 'Posted' },
  auto: { tone: 'muted', label: 'Auto daily' },
};
const PERIOD = `${BS_MONTHS[DEMO_MONTH]} 2083`;
const PERIOD_START = isoBS(dayDate(1));
const PERIOD_END = isoBS(dayDate(monthDays(2083, DEMO_MONTH)));

export function PayrollModule() {
  const { staff, holidays, weeklyOff, leaves, extraAbsences, setExtraAbsence, txns, setTxns, posted, setPosted, focusEmployee, go } = useDemo();
  const [tab, setTab] = useState<Tab>('run');
  const [filter, setFilter] = useState<RunFilter>('all');
  const [balanceFilter, setBalanceFilter] = useState<'all' | 'owed' | 'overpaid'>('all');
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<number | null>(focusEmployee);
  const [confirm, setConfirm] = useState<{ employeeId?: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const rows = staff.map((e) => {
    const pay = computePay(e, holidays, weeklyOff, leaves, extraAbsences);
    const status: Status = e.salaryType === 'hourly' ? 'auto' : posted.includes(e.id) ? 'posted' : 'ready';
    return { e, pay, status };
  });
  const salaried = rows.filter((r) => r.status !== 'auto');
  const totals = {
    gross: salaried.reduce((s, r) => s + r.pay.gross, 0),
    deductions: salaried.reduce((s, r) => s + r.pay.deduction, 0),
    net: salaried.reduce((s, r) => s + r.pay.net, 0),
    hourly: rows.filter((r) => r.status === 'auto').reduce((s, r) => s + r.pay.net, 0),
    ready: rows.filter((r) => r.status === 'ready').length,
    posted: rows.filter((r) => r.status === 'posted').length,
  };
  const upcoming = salaried[0]?.pay.upcoming ?? 0;

  const balances = staff.map((e) => ({ e, due: dueFor(e, txns, holidays, weeklyOff, leaves) }));
  const outstanding = balances.reduce((s, b) => s + Math.max(0, b.due), 0);
  const owed = balances.filter((b) => b.due > 0).length;
  const overpaid = balances.filter((b) => b.due < 0).length;

  const q = search.trim().toLowerCase();
  const match = (e: Employee) => !q || e.name.toLowerCase().includes(q) || String(e.code).includes(q) || DEPTS[e.dept].toLowerCase().includes(q);
  const visible = rows.filter((r) => (filter === 'all' || r.status === filter) && match(r.e));
  const visibleBalances = balances
    .filter((b) => balanceFilter === 'all' || (balanceFilter === 'owed' ? b.due > 0 : b.due < 0))
    .filter((b) => match(b.e));

  const confirmRow = confirm?.employeeId ? rows.find((r) => r.e.id === confirm.employeeId) : undefined;
  const toPost = confirmRow ? [confirmRow] : salaried;

  const post = () => {
    const ids = toPost.map((r) => r.e.id);
    setTxns((all) => {
      const kept = all.filter((t) => !(ids.includes(t.employeeId) && (t.kind === 'salary' || t.kind === 'deduction')));
      let id = Date.now();
      const added = toPost.flatMap((r) => {
        const out: Txn[] = [{ id: id++, employeeId: r.e.id, day: DEMO_DAY, amount: r.e.monthlySalary, desc: `Monthly salary: ${PERIOD}`, kind: 'salary' }];
        if (r.pay.deduction) {
          out.push({
            id: id++, employeeId: r.e.id, day: DEMO_DAY, amount: -r.pay.deduction, kind: 'deduction',
            desc: `Salary deduction for ${PERIOD}: ${r.pay.absent} absent day${r.pay.absent === 1 ? '' : 's'} × ${npr(r.pay.perDay, { decimals: true })}/day`,
          });
        }
        return out;
      });
      return [...kept, ...added];
    });
    setPosted((p) => [...new Set([...p, ...ids])]);
    const ded = toPost.reduce((s, r) => s + r.pay.deduction, 0);
    setNotice(
      confirmRow
        ? `Posted ${confirmRow.e.name}'s ${PERIOD} salary.`
        : `Posted ${PERIOD} salary for ${toPost.length} employees, with ${npr(ded)} in absence deductions.`,
    );
    setConfirm(null);
  };

  return (
    <>
      <PageHeader
        title="Payroll"
        eyebrow={
          <>
            Pay run — {PERIOD} · {PERIOD_START} → {PERIOD_END}
            {upcoming > 0 && <span className="text-ochre"> · In progress, {upcoming} working days to go</span>}
          </>
        }
        actions={
          <>
            <select aria-label="Month" defaultValue={DEMO_MONTH} className="h-9 rounded-[7px] border border-line bg-card px-2.5 text-sm text-ink">
              <option value={DEMO_MONTH}>{BS_MONTHS[DEMO_MONTH]}</option>
            </select>
            <select aria-label="Year" defaultValue="2083" className="h-9 rounded-[7px] border border-line bg-card px-2.5 font-mono text-sm text-ink">
              <option>2083</option>
            </select>
            <Button className="h-9 rounded-[7px] bg-ink px-4 text-card hover:bg-ink/90" onClick={() => setConfirm({})} disabled={!salaried.length}>
              <Send className="mr-1.5 h-4 w-4" />
              {totals.ready === 0 && totals.posted > 0 ? 'Re-post salaries' : 'Post salaries'}
            </Button>
          </>
        }
      />

      {notice && (
        <div className="mb-6 flex items-start justify-between gap-3 rounded-xl border border-present/30 bg-present-soft px-4 py-3 text-sm text-present">
          <span className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 shrink-0" /> {notice}</span>
          <span className="flex shrink-0 gap-3">
            <button onClick={() => go('transactions')} className="font-mono text-xs underline">View ledger</button>
            <button onClick={() => setNotice(null)} className="font-mono text-xs opacity-70 hover:opacity-100">Dismiss</button>
          </span>
        </div>
      )}

      <div className="mb-9 grid grid-cols-1 gap-5 @xl:grid-cols-2 @4xl:grid-cols-4">
        <Ticket compact label="Gross salaries" value={npr(totals.gross)} meta={`${salaried.length} salaried staff this month`} foot="NO. 001 — GROSS"
          icon={<Banknote className="size-[15px]" />} iconBg="#EEF0F3" iconColor="var(--ink)" />
        <Ticket compact label="Absence deductions" value={npr(totals.deductions)} meta="Absent working days × per-day rate" foot="NO. 002 — DEDUCTIONS"
          icon={<MinusCircle className="size-[15px]" />} iconBg="var(--absent-soft)" iconColor="var(--absent)" valueColor="text-absent" />
        <Ticket compact label="Net payable" value={npr(totals.net)} meta={totals.hourly ? `+ ${npr(totals.hourly)} earned by hourly staff` : 'After deductions'}
          foot="NO. 003 — NET PAY" icon={<Wallet className="size-[15px]" />} iconBg="var(--present-soft)" iconColor="var(--present)" valueColor="text-present" />
        <Ticket compact flag={overpaid > 0} label="Outstanding balance" value={npr(outstanding)} meta={`${owed} owed${overpaid ? ` · ${overpaid} overpaid` : ''}`}
          foot="NO. 004 — LEDGER DUE" icon={<ArrowUpRight className="size-[15px]" />} iconBg="var(--ochre-soft)" iconColor="var(--ochre)"
          onClick={() => setTab('balances')} />
      </div>

      <Panel
        title={tab === 'run' ? `${PERIOD} pay run` : 'Employee balances'}
        subtitle={
          tab === 'run'
            ? 'Review every salary before posting. Nothing is saved until you post, and re-posting a month replaces its earlier entries.'
            : 'Running balance per employee: salaries posted minus payments made.'
        }
        action={
          <label className="relative w-full @2xl:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, code, department"
              className="h-9 w-full rounded-[7px] border border-line bg-paper/40 pl-8 pr-3 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-ochre/30" />
          </label>
        }
      >
        <LineTabs
          value={tab}
          onChange={(v) => { setTab(v); setExpanded(null); }}
          tabs={[
            { value: 'run', label: 'Pay run', count: rows.length },
            { value: 'balances', label: 'Balances', count: balances.length },
          ]}
        />

        {tab === 'run' ? (
          <>
            <div className="flex flex-wrap gap-1.5 pt-4">
              {([['all', 'All', rows.length], ['ready', 'Ready', totals.ready], ['posted', 'Posted', totals.posted], ['auto', 'Hourly', rows.length - salaried.length]] as [RunFilter, string, number][]).map(([v, label, n]) => (
                <button key={v} onClick={() => setFilter(v)}
                  className={cn('h-7 rounded-full border px-3 text-xs transition-colors', filter === v ? 'border-ink bg-ink text-card' : 'border-line bg-card text-muted hover:text-ink')}>
                  {label} <span className="ml-0.5 font-mono opacity-70">{n}</span>
                </button>
              ))}
            </div>
            {visible.length === 0 ? (
              <EmptyState icon={<Wallet className="h-10 w-10" />} title="Nobody here">No employees match this filter.</EmptyState>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full border-separate border-spacing-0">
                  <thead>
                    <tr>
                      <th className={cn(ledgerTh, 'w-6 px-1')} />
                      <th className={ledgerTh}>Employee</th>
                      <th className={cn(ledgerTh, 'hidden @6xl:table-cell')}>Type</th>
                      <th className={cn(ledgerTh, 'text-right')}>Working</th>
                      <th className={cn(ledgerTh, 'text-right')}>Present</th>
                      <th className={cn(ledgerTh, 'hidden text-right @6xl:table-cell')}>Leave</th>
                      <th className={cn(ledgerTh, 'text-right')}>Absent</th>
                      <th className={cn(ledgerTh, 'text-right')}>Deduction</th>
                      <th className={cn(ledgerTh, 'text-right')}>Net pay</th>
                      <th className={ledgerTh}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map(({ e, pay, status }) => {
                      const open = expanded === e.id;
                      const hourly = status === 'auto';
                      return (
                        <Fragment key={e.id}>
                          <tr className={cn(ledgerRow, 'cursor-pointer hover:bg-ochre-soft/40')} onClick={() => setExpanded(open ? null : e.id)}>
                            <td className={cn(ledgerTd, 'px-1 text-muted')}>{open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                            <td className={ledgerTd}>
                              <div className="flex items-center gap-2.5">
                                <PersonAvatar name={e.name} id={e.id} />
                                <div className="min-w-0">
                                  <p className="truncate font-medium text-ink">{e.name}</p>
                                  <p className="truncate font-mono text-[0.6875rem] text-muted">{e.code} · {DEPTS[e.dept]}</p>
                                </div>
                              </div>
                            </td>
                            <td className={cn(ledgerTd, 'hidden text-xs text-muted @6xl:table-cell')}>{hourly ? 'Hourly' : 'Monthly'}</td>
                            <td className={cn(ledgerTd, 'text-right font-mono')}>{pay.working}</td>
                            <td className={cn(ledgerTd, 'text-right font-mono text-present')}>{pay.present}</td>
                            <td className={cn(ledgerTd, 'hidden text-right font-mono @6xl:table-cell')}>{hourly ? '—' : pay.paidLeave}</td>
                            <td className={cn(ledgerTd, 'text-right font-mono', pay.absent ? 'text-absent' : 'text-muted')}>
                              {hourly ? '—' : pay.absent}
                              {!hourly && pay.upcoming > 0 && <span className="block text-[0.625rem] text-muted">+{pay.upcoming} to go</span>}
                            </td>
                            <td className={cn(ledgerTd, 'text-right font-mono text-absent')}>
                              {hourly || !pay.deduction ? <span className="text-muted">—</span> : npr(-pay.deduction, { decimals: true })}
                            </td>
                            <td className={cn(ledgerTd, 'text-right font-mono font-semibold text-ink')}>{npr(pay.net, { decimals: true })}</td>
                            <td className={ledgerTd}><Pill tone={STATUS_PILL[status].tone}>{STATUS_PILL[status].label}</Pill></td>
                          </tr>
                          {open && (
                            <tr>
                              <td colSpan={10} className="whitespace-normal border-b border-line bg-paper/50 px-4 py-4">
                                <Breakdown
                                  e={e}
                                  pay={pay}
                                  status={status}
                                  extra={extraAbsences[e.id] ?? 0}
                                  onExtra={(n) => setExtraAbsence(e.id, n)}
                                  onPostOne={() => setConfirm({ employeeId: e.id })}
                                  onLedger={() => go('transactions', { employee: e.id })}
                                />
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                  {filter === 'all' && !q && (
                    <tfoot>
                      <tr>
                        <td colSpan={7} className="border-t-2 border-line px-3 py-3 font-mono text-[0.6875rem] uppercase tracking-[0.1em] text-muted">Salaried total</td>
                        <td className="border-t-2 border-line px-3 py-3 text-right font-mono text-[0.84375rem] text-absent">{npr(-totals.deductions, { decimals: true })}</td>
                        <td className="border-t-2 border-line px-3 py-3 text-right font-mono text-[0.84375rem] font-semibold text-ink">{npr(totals.net, { decimals: true })}</td>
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
              {([['all', 'All', balances.length], ['owed', 'Owed', owed], ['overpaid', 'Overpaid', overpaid]] as ['all' | 'owed' | 'overpaid', string, number][]).map(([v, label, n]) => (
                <button key={v} onClick={() => setBalanceFilter(v)}
                  className={cn('h-7 rounded-full border px-3 text-xs transition-colors', balanceFilter === v ? 'border-ink bg-ink text-card' : 'border-line bg-card text-muted hover:text-ink')}>
                  {label} <span className="ml-0.5 font-mono opacity-70">{n}</span>
                </button>
              ))}
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-separate border-spacing-0">
                <thead>
                  <tr>
                    <th className={ledgerTh}>Employee</th>
                    <th className={cn(ledgerTh, 'hidden @3xl:table-cell')}>Branch</th>
                    <th className={cn(ledgerTh, 'hidden @3xl:table-cell')}>Department</th>
                    <th className={cn(ledgerTh, 'text-right')}>Rate</th>
                    <th className={cn(ledgerTh, 'text-right')}>Balance due</th>
                    <th className={ledgerTh} />
                  </tr>
                </thead>
                <tbody>
                  {visibleBalances.map(({ e, due }) => (
                    <tr key={e.id} className={ledgerRow}>
                      <td className={ledgerTd}>
                        <div className="flex items-center gap-2.5">
                          <PersonAvatar name={e.name} id={e.id} />
                          <div>
                            <p className="font-medium text-ink">{e.name}</p>
                            <p className="font-mono text-[0.6875rem] text-muted">{e.code}</p>
                          </div>
                        </div>
                      </td>
                      <td className={cn(ledgerTd, 'hidden text-muted @3xl:table-cell')}>{BRANCHES[e.branch]}</td>
                      <td className={cn(ledgerTd, 'hidden text-muted @3xl:table-cell')}>{DEPTS[e.dept]}</td>
                      <td className={cn(ledgerTd, 'text-right font-mono')}>{e.salaryType === 'hourly' ? `${npr(e.hourlyRate)}/hr` : `${npr(e.monthlySalary)}/mo`}</td>
                      <td className={cn(ledgerTd, 'text-right font-mono font-semibold', due > 0 ? 'text-present' : due < 0 ? 'text-absent' : 'text-muted')}>
                        {npr(due, { decimals: true })}
                      </td>
                      <td className={cn(ledgerTd, 'text-right')}>
                        <button onClick={() => go('transactions', { employee: e.id })} className="whitespace-nowrap font-mono text-[0.6875rem] text-ochre hover:underline">Ledger →</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Panel>

      <Dialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent className="max-w-md rounded-xl border-line bg-card">
          <DialogHeader>
            <DialogTitle className="font-heading text-xl">{confirmRow ? `Post ${confirmRow.e.name}'s salary?` : `Post ${PERIOD} salaries?`}</DialogTitle>
            <DialogDescription>
              {confirmRow
                ? 'This adds the salary and any absence deduction to their ledger.'
                : `This adds salary and absence deductions to the ledger of ${salaried.length} salaried employees.`}{' '}
              Posting the same month again replaces the earlier entries.
            </DialogDescription>
          </DialogHeader>
          <dl className="mt-2 divide-y divide-line rounded-lg border border-line text-sm">
            {[
              ['Gross', npr(toPost.reduce((s, r) => s + r.pay.gross, 0), { decimals: true }), 'text-ink'],
              ['Deductions', npr(-toPost.reduce((s, r) => s + r.pay.deduction, 0), { decimals: true }), 'text-absent'],
              ['Net to ledger', npr(toPost.reduce((s, r) => s + r.pay.net, 0), { decimals: true }), 'text-present font-semibold'],
            ].map(([k, v, cls]) => (
              <div key={k} className="flex justify-between px-3 py-2.5">
                <dt className="text-muted">{k}</dt>
                <dd className={cn('font-mono', cls)}>{v}</dd>
              </div>
            ))}
          </dl>
          <DialogFooter>
            <Button variant="outline" className="rounded-[7px]" onClick={() => setConfirm(null)}>Cancel</Button>
            <Button className="rounded-[7px] bg-ink text-card hover:bg-ink/90" onClick={post}>
              <Send className="mr-1.5 h-4 w-4" /> Post to ledger
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Breakdown({ e, pay, status, extra, onExtra, onPostOne, onLedger }: {
  e: Employee;
  pay: Pay;
  status: Status;
  extra: number;
  onExtra: (n: number) => void;
  onPostOne: () => void;
  onLedger: () => void;
}) {
  const line = (label: string, hint: string | null, value: string, cls = 'text-ink') => (
    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
      <div>
        <p className="text-[0.8125rem] text-ink">{label}</p>
        {hint && <p className="font-mono text-[0.6875rem] text-muted">{hint}</p>}
      </div>
      <span className={cn('whitespace-nowrap font-mono text-[0.8125rem]', cls)}>{value}</span>
    </div>
  );

  if (status === 'auto') {
    return (
      <div className="grid gap-4 @3xl:grid-cols-[1fr_auto] @3xl:items-start">
        <div className="divide-y divide-line rounded-lg border border-line bg-card">
          {line('Hourly rate', 'Paid per day from check-in to check-out', `${npr(e.hourlyRate)}/hr`)}
          {line('Overtime rate', 'Used for work on weekly offs and holidays', `${npr(e.overtimeRate)}/hr`)}
          {line('Days worked', `${pay.present} of ${pay.working} working days · ${pay.hours} hrs`, String(pay.present))}
          {line(`Earned in ${PERIOD}`, 'Already posted to the ledger each day', npr(pay.net, { decimals: true }), 'text-present font-semibold')}
        </div>
        <div className="max-w-xs space-y-3 text-xs text-muted">
          <p>Hourly staff don&apos;t need a monthly run. Each finished day is posted automatically when they check out.</p>
          <button onClick={onLedger} className="font-mono text-[0.6875rem] text-ochre hover:underline">Open ledger →</button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-4 @3xl:grid-cols-[1fr_230px] @3xl:items-start">
      <div className="divide-y divide-line rounded-lg border border-line bg-card">
        {line('Monthly salary', null, npr(e.monthlySalary, { decimals: true }))}
        {line('Per-day rate', `${npr(e.monthlySalary)} ÷ ${pay.working} working days`, npr(pay.perDay, { decimals: true }), 'text-muted')}
        {line(
          'Absence deduction',
          `${pay.absent} absent day${pay.absent === 1 ? '' : 's'}${pay.unpaidLeave ? ` (incl. ${pay.unpaidLeave} unpaid leave)` : ''} × ${npr(pay.perDay, { decimals: true })}`,
          npr(-pay.deduction, { decimals: true }),
          'text-absent',
        )}
        <div className="flex items-center justify-between bg-paper/60 px-4 py-3">
          <span className="font-semibold text-ink">Net pay</span>
          <span className="font-mono text-base font-semibold text-ink">{npr(pay.net, { decimals: true })}</span>
        </div>
      </div>
      <div className="space-y-3 text-xs text-muted">
        <p>
          <span className="font-mono text-present">{pay.present}</span> present · <span className="font-mono">{pay.paidLeave}</span> paid leave (counted as present) ·{' '}
          <span className="font-mono text-absent">{pay.absent}</span> absent
        </p>
        {pay.upcoming > 0 && (
          <p className="text-ochre">{pay.upcoming} working days are still to come. They aren&apos;t counted as absences yet.</p>
        )}
        <div className="rounded-[7px] border border-dashed border-ochre/50 bg-ochre-soft/40 p-2.5">
          <p className="mb-1.5 font-mono text-[0.625rem] uppercase tracking-[0.1em] text-ochre">Demo: mark days absent</p>
          <div className="flex items-center gap-2">
            <button onClick={() => onExtra(extra - 1)} disabled={extra === 0} className="flex size-7 items-center justify-center rounded-[6px] border border-line bg-card text-ink disabled:opacity-40" aria-label="One fewer absence">
              <Minus className="size-3.5" />
            </button>
            <span className="w-6 text-center font-mono text-sm text-ink">{extra}</span>
            <button onClick={() => onExtra(extra + 1)} disabled={pay.present === 0} className="flex size-7 items-center justify-center rounded-[6px] border border-line bg-card text-ink disabled:opacity-40" aria-label="One more absence">
              <Plus className="size-3.5" />
            </button>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Button variant="outline" size="sm" className="justify-start rounded-[7px]" onClick={onPostOne}>
            <Send className="mr-1.5 h-3.5 w-3.5" /> {status === 'posted' ? 'Re-post' : 'Post'} for this person
          </Button>
          <button onClick={onLedger} className="text-left font-mono text-[0.6875rem] text-ochre hover:underline">Open ledger →</button>
        </div>
        {status === 'posted' && (
          <p className="flex items-start gap-1.5"><AlertTriangle className="mt-0.5 size-3 shrink-0" /> Changed something after posting? Re-post to update the ledger.</p>
        )}
      </div>
    </div>
  );
}
