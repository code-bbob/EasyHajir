'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/hooks/useAuth';
import { apiClient } from '@/lib/api-client';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Wallet, TrendingUp, ArrowDownLeft, ArrowUpRight, ChevronLeft, ChevronRight, Banknote } from 'lucide-react';
import {
  EmptyState,
  Meter,
  PageHeader,
  Panel,
  Pill,
  Ticket,
  ledgerRow,
  ledgerTd,
  ledgerTh,
  npr,
} from '@/components/ledger';

interface MonthlySummary {
  month: string;
  total_earned: number;
  total_paid: number;
  total_deducted?: number;
  net: number;
  transaction_count: number;
}

interface PayrollSummaryData {
  employee: {
    id: number;
    name: string;
    employee_code: string;
    salary_type: string;
    hourly_rate: number | null;
    monthly_salary: number | null;
  } | null;
  current_due: number;
  monthly_summary: MonthlySummary[];
}

interface Transaction {
  id: number;
  amount: number;
  date: string;
  date_ad: string;
  date_bs: string | null;
  desc: string;
  daily_salary: boolean;
  monthly_salary: boolean;
  running_balance: number | null;
}

interface TransactionsData {
  employee: { id: number; name: string; employee_code: string; due: number } | null;
  summary: { total_earned: number; total_paid: number; net: number };
  transactions: Transaction[];
  count: number;
  next: string | null;
  previous: string | null;
}

export default function PayrollPage() {
  const { loading: authLoading, isAuthenticated } = useAuth();
  const router = useRouter();
  const [summaryData, setSummaryData] = useState<PayrollSummaryData | null>(null);
  const [txData, setTxData] = useState<TransactionsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [txLoading, setTxLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string>('');
  const [txPage, setTxPage] = useState(1);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      router.push('/login');
    }
  }, [authLoading, isAuthenticated, router]);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;

    const fetchSummary = async () => {
      try {
        setLoading(true);
        const result = await apiClient.payroll.summary();
        if (!cancelled) setSummaryData(result);
      } catch (err: unknown) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load payroll data');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchSummary();
    return () => { cancelled = true; };
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;

    const fetchTransactions = async () => {
      try {
        setTxLoading(true);
        const result = await apiClient.payroll.transactions({
          month: selectedMonth || undefined,
          page: txPage,
        });
        if (!cancelled) setTxData(result);
      } catch (err: unknown) {
        console.error('Failed to load transactions:', err);
      } finally {
        if (!cancelled) setTxLoading(false);
      }
    };

    fetchTransactions();
    return () => { cancelled = true; };
  }, [isAuthenticated, selectedMonth, txPage]);

  const monthlySummary = summaryData?.monthly_summary || [];
  const transactions = txData?.transactions || [];
  const totalPages = Math.max(1, Math.ceil((txData?.count || 0) / 30));

  const currentMonthLabel = (() => {
    if (!selectedMonth) return 'All Time';
    const [y, m] = selectedMonth.split('-');
    const date = new Date(Number(y), Number(m) - 1);
    return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  })();

  if (authLoading || loading) {
    return (
      <div className="flex-1 px-4 sm:px-6 lg:px-10 py-7 w-full space-y-6">
        <Skeleton className="h-12 w-56" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-36 w-full" />)}
        </div>
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex-1 px-4 sm:px-6 lg:px-10 py-7">
        <div className="max-w-md rounded-xl border border-[#D9BFB2] bg-absent-soft p-5">
          <h2 className="font-heading text-lg text-absent">Couldn&apos;t load your payroll</h2>
          <p className="mt-1 text-sm text-[#6E3123]">{error}</p>
          <Button className="mt-4 rounded-[7px] bg-ink text-card hover:bg-ink/90" onClick={() => window.location.reload()}>
            Retry
          </Button>
        </div>
      </div>
    );
  }

  if (!summaryData?.employee) {
    return (
      <div className="flex-1 px-4 sm:px-6 lg:px-10 py-7">
        <EmptyState icon={<Wallet className="h-12 w-12" />} title="No payroll yet">
          Your profile isn&apos;t linked to a payroll account. Ask your admin to set your salary.
        </EmptyState>
      </div>
    );
  }

  const emp = summaryData.employee;
  const latest = monthlySummary[0];
  const rateLabel =
    emp.salary_type === 'hourly'
      ? `${npr(emp.hourly_rate)}/hr`
      : emp.monthly_salary != null ? `${npr(emp.monthly_salary)}/mo` : 'Not set';
  const txKind = (tx: Transaction) => {
    if (tx.amount < 0 && tx.monthly_salary) return { tone: 'absent' as const, label: 'Deduction' };
    if (tx.amount < 0) return { tone: 'ink' as const, label: 'Payment' };
    if (tx.monthly_salary) return { tone: 'present' as const, label: 'Salary' };
    if (tx.daily_salary) return { tone: 'ochre' as const, label: 'Daily pay' };
    return { tone: 'muted' as const, label: 'Credit' };
  };

  return (
    <div className="flex-1 px-4 sm:px-6 lg:px-10 py-7 w-full">
      <PageHeader
        title="My Payroll"
        eyebrow={`Pay ledger — ${emp.name} · ${emp.employee_code}`}
        actions={<Pill tone="ochre">{emp.salary_type === 'hourly' ? 'Hourly' : emp.salary_type === 'daily_by_presence' ? 'By presence' : 'Monthly'} · {rateLabel}</Pill>}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-9">
        <Ticket
          compact
          label="Balance due to you"
          value={npr(summaryData.current_due)}
          meta={summaryData.current_due >= 0 ? 'Earned but not yet paid' : 'Paid in advance'}
          foot="NO. 001 — BALANCE"
          icon={<Wallet className="size-[15px]" />}
          iconBg="var(--ochre-soft)"
          iconColor="var(--ochre)"
          valueColor={summaryData.current_due >= 0 ? 'text-ink' : 'text-absent'}
        />
        <Ticket
          compact
          label="Earned this month"
          value={npr(latest?.total_earned)}
          meta={latest ? `${latest.month}${latest.total_deducted ? ` · after ${npr(latest.total_deducted)} absence deduction` : ''}` : 'No activity yet'}
          foot="NO. 002 — EARNED"
          icon={<TrendingUp className="size-[15px]" />}
          iconBg="var(--present-soft)"
          iconColor="var(--present)"
          valueColor="text-present"
        />
        <Ticket
          compact
          label="Paid this month"
          value={npr(latest?.total_paid)}
          meta={latest?.month ?? 'No payments yet'}
          foot="NO. 003 — PAID OUT"
          icon={<ArrowUpRight className="size-[15px]" />}
          iconBg="#EEF0F3"
          iconColor="var(--ink)"
        />
        <Ticket
          compact
          label="Salary"
          value={rateLabel}
          meta={emp.salary_type === 'hourly' ? 'Paid daily from attendance' : 'Absent days are deducted'}
          foot="NO. 004 — RATE"
          icon={<Banknote className="size-[15px]" />}
          iconBg="#EEF0F3"
          iconColor="var(--ink)"
        />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-5">
        <Panel title="Monthly statements" subtitle="Pick a month to see its transactions">
          {monthlySummary.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">No statements yet.</p>
          ) : (
            <ul className="space-y-2">
              {monthlySummary.map((m) => {
                const on = selectedMonth === m.month;
                return (
                  <li key={m.month}>
                    <button
                      onClick={() => { setSelectedMonth(on ? '' : m.month); setTxPage(1); }}
                      className={cn(
                        'w-full rounded-[10px] border px-4 py-3 text-left transition-colors',
                        on ? 'border-ochre bg-ochre-soft/50' : 'border-line bg-card hover:border-ochre/40',
                      )}
                    >
                      <div className="flex items-baseline justify-between">
                        <span className="font-mono text-[0.75rem] uppercase tracking-[0.06em] text-ink">{m.month}</span>
                        <span className="font-mono text-[0.9375rem] font-semibold text-ink">{npr(m.net)}</span>
                      </div>
                      <div className="mt-2">
                        <Meter value={m.total_paid} max={Math.max(m.total_earned, 1)} tone="present" />
                      </div>
                      <div className="mt-1.5 flex justify-between gap-2 font-mono text-[0.6875rem] text-muted">
                        <span>earned {npr(m.total_earned)}</span>
                        <span>paid {npr(m.total_paid)}</span>
                      </div>
                      {m.total_deducted ? (
                        <p className="mt-0.5 font-mono text-[0.6875rem] text-absent">incl. −{npr(m.total_deducted)} for absences</p>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <Panel
          title="Transactions"
          subtitle={`${currentMonthLabel} · ${txData?.count || 0} entries`}
          action={
            selectedMonth ? (
              <button onClick={() => { setSelectedMonth(''); setTxPage(1); }} className="font-mono text-[0.6875rem] text-ochre hover:underline">
                Show all months
              </button>
            ) : undefined
          }
        >
          {txLoading ? (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => <Skeleton key={i} className="h-10 w-full" />)}
            </div>
          ) : transactions.length === 0 ? (
            <EmptyState icon={<Wallet className="h-10 w-10" />} title="No transactions">
              {selectedMonth ? 'Nothing was posted in this month.' : 'Your salary entries will appear here.'}
            </EmptyState>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full border-separate border-spacing-0">
                  <thead>
                    <tr>
                      <th className={ledgerTh}>Date</th>
                      <th className={ledgerTh}>Entry</th>
                      <th className={cn(ledgerTh, 'text-right')}>Amount</th>
                      <th className={cn(ledgerTh, 'text-right')}>Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transactions.map((tx) => {
                      const kind = txKind(tx);
                      return (
                        <tr key={tx.id} className={ledgerRow}>
                          <td className={cn(ledgerTd, 'font-mono text-[0.8125rem]')}>
                            {tx.date_bs || tx.date_ad || tx.date}
                            {tx.date_bs && tx.date_ad && <span className="block text-[0.6875rem] text-muted">{tx.date_ad}</span>}
                          </td>
                          <td className={cn(ledgerTd, 'whitespace-normal')}>
                            <Pill tone={kind.tone}>{kind.label}</Pill>
                            <p className="mt-1 text-[0.8125rem] text-muted">{tx.desc || '—'}</p>
                          </td>
                          <td className={cn(ledgerTd, 'text-right font-mono', tx.amount >= 0 ? 'text-present' : 'text-absent')}>
                            <span className="inline-flex items-center gap-1">
                              {tx.amount >= 0 ? <ArrowDownLeft className="h-3.5 w-3.5" /> : <ArrowUpRight className="h-3.5 w-3.5" />}
                              {npr(Math.abs(tx.amount), { decimals: true })}
                            </span>
                          </td>
                          <td className={cn(ledgerTd, 'text-right font-mono text-ink')}>
                            {tx.running_balance != null ? npr(tx.running_balance, { decimals: true }) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 flex items-center justify-between">
                <span className="font-mono text-[0.6875rem] text-muted">
                  {txData?.count ? `${transactions.length} of ${txData.count}` : `${transactions.length} entries`}
                </span>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" className="rounded-[7px]" onClick={() => setTxPage((p) => Math.max(p - 1, 1))} disabled={txPage === 1 || txLoading} aria-label="Previous page">
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span className="font-mono text-xs text-ink">{txPage} / {totalPages}</span>
                  <Button variant="outline" size="sm" className="rounded-[7px]" onClick={() => setTxPage((p) => Math.min(p + 1, totalPages))} disabled={txPage === totalPages || txLoading} aria-label="Next page">
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </>
          )}
        </Panel>
      </div>
    </div>
  );
}
