'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/hooks/useAuth';
import { apiClient } from '@/lib/api-client';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { formatCurrency } from '@/lib/utils';
import { Wallet, TrendingUp, TrendingDown, ArrowDownLeft, ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react';

interface MonthlySummary {
  month: string;
  total_earned: number;
  total_paid: number;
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
      <div className="flex-1 py-8 px-4 sm:px-6 lg:px-8 space-y-6 max-w-7xl mx-auto w-full">
        <Skeleton className="h-10 w-1/3 mb-6" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
        <Skeleton className="h-64 w-full mt-6" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <div className="text-center p-6 bg-white dark:bg-zinc-900/50 backdrop-blur-md rounded-xl shadow-lg border border-red-200 dark:border-red-900/50 max-w-md">
          <h2 className="text-xl font-bold text-red-600 mb-2">Error Loading Payroll</h2>
          <p className="text-zinc-600 dark:text-zinc-400 mb-4">{error}</p>
          <button
            onClick={() => window.location.reload()}
            className="bg-red-600 hover:bg-red-700 text-white font-medium py-2 px-6 rounded-full transition-all duration-300"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!summaryData?.employee) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <div className="text-center p-6">
          <Wallet className="h-12 w-12 text-zinc-300 dark:text-zinc-600 mx-auto mb-4" />
          <h2 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">No Payroll Data</h2>
          <p className="text-zinc-500">Your employee profile is not linked to a payroll account.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 py-8 px-4 sm:px-6 lg:px-8 space-y-8 w-full">
      {/* Header */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">
            My Payroll
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Payroll overview for {summaryData.employee.name}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {summaryData.employee.salary_type === 'hourly' && (
            <Badge className="bg-amber-500/10 text-amber-600 dark:text-amber-400 border-0 text-sm px-3 py-1">
              Hourly — Rs. {summaryData.employee.hourly_rate || 0}/hr
            </Badge>
          )}
          {summaryData.employee.salary_type !== 'hourly' && summaryData.employee.monthly_salary != null && (
            <Badge className="bg-amber-500/10 text-amber-600 dark:text-amber-400 border-0 text-sm px-3 py-1">
              {summaryData.employee.salary_type === 'daily_by_presence' ? 'By presence' : 'Monthly'} — Rs. {summaryData.employee.monthly_salary}
            </Badge>
          )}
        </div>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
        <StatCard
          title="Current Due"
          value={formatCurrency(summaryData.current_due)}
          desc="Outstanding balance"
          icon={<Wallet className="h-5 w-5" />}
          color="amber"
        />
        <StatCard
          title="This Month Earned"
          value={formatCurrency(monthlySummary[0]?.total_earned)}
          desc={monthlySummary[0]?.month || 'No data'}
          icon={<TrendingUp className="h-5 w-5" />}
          color="emerald"
        />
        <StatCard
          title="This Month Paid"
          value={formatCurrency(monthlySummary[0]?.total_paid)}
          desc={monthlySummary[0]?.month || 'No data'}
          icon={<TrendingDown className="h-5 w-5" />}
          color="blue"
        />
      </div>

      {/* Monthly Summary Cards */}
      {monthlySummary.length > 0 && (
        <div>
          <h2 className="text-xl font-bold text-foreground mb-4">Monthly Breakdown</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {monthlySummary.map((m) => (
              <button
                key={m.month}
                onClick={() => {
                  setSelectedMonth(selectedMonth === m.month ? '' : m.month);
                  setTxPage(1);
                }}
                className={`text-left p-4 rounded-xl border transition-all ${
                  selectedMonth === m.month
                    ? 'border-amber-400 bg-amber-50 dark:bg-amber-500/10 dark:border-amber-500/30'
                    : 'border-border bg-card hover:border-border/80'
                }`}
              >
                <div className="text-xs font-mono uppercase tracking-wider text-muted-foreground mb-2">
                  {m.month}
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Earned</span>
                    <span className="font-medium text-emerald-600 dark:text-emerald-400">{formatCurrency(m.total_earned)}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Paid</span>
                    <span className="font-medium text-blue-600 dark:text-blue-400">{formatCurrency(m.total_paid)}</span>
                  </div>
                  <div className="flex justify-between text-sm border-t border-border pt-1 mt-1">
                    <span className="text-muted-foreground">Net</span>
                    <span className="font-semibold text-foreground">{formatCurrency(m.net)}</span>
                  </div>
                </div>
                <div className="text-xs text-muted-foreground mt-2">{m.transaction_count} transactions</div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Transactions Table */}
      <Card className="shadow-sm border-border/50">
        <CardHeader className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border-b border-border/60">
          <div>
            <CardTitle>Transaction History</CardTitle>
            <CardDescription>
              {currentMonthLabel} — {txData?.count || 0} transactions
            </CardDescription>
          </div>
          {selectedMonth && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => { setSelectedMonth(''); setTxPage(1); }}
            >
              Clear Filter
            </Button>
          )}
        </CardHeader>
        <CardContent className="p-0">
          {txLoading ? (
            <div className="space-y-2 p-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : transactions.length === 0 ? (
            <div className="flex min-h-[18rem] flex-col items-center justify-center gap-3 px-6 py-12 text-center">
              <Wallet className="h-10 w-10 text-muted-foreground/60" />
              <div>
                <h3 className="text-lg font-semibold">No transactions found</h3>
                <p className="text-sm text-muted-foreground">
                  {selectedMonth ? 'No transactions for this month.' : 'No payroll transactions yet.'}
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="overflow-x-auto px-2">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead className="text-right">Balance</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {transactions.map((tx) => (
                      <TableRow key={tx.id} className="transition-colors hover:bg-muted/50">
                        <TableCell className="whitespace-nowrap font-medium">
                          {tx.date_bs || tx.date_ad || tx.date}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {tx.desc || (tx.daily_salary ? 'Daily salary' : '—')}
                        </TableCell>
                        <TableCell className="text-right">
                          <span className={`inline-flex items-center gap-1 font-medium ${
                            tx.amount > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-blue-600 dark:text-blue-400'
                          }`}>
                            {tx.amount > 0 ? (
                              <ArrowDownLeft className="h-3.5 w-3.5" />
                            ) : (
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            )}
                            {formatCurrency(Math.abs(tx.amount))}
                          </span>
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          {tx.running_balance != null ? formatCurrency(tx.running_balance) : '—'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <div className="flex items-center justify-between gap-4 border-t border-border/60 px-6 py-4">
                <div className="text-sm text-muted-foreground">
                  {txData?.count ? `Showing ${transactions.length} of ${txData.count}` : `${transactions.length} results`}
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setTxPage((p) => Math.max(p - 1, 1))}
                    disabled={txPage === 1 || txLoading}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span className="text-sm font-medium">
                    {txPage} / {totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setTxPage((p) => Math.min(p + 1, totalPages))}
                    disabled={txPage === totalPages || txLoading}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function StatCard({ title, value, desc, icon, color }: {
  title: string;
  value: string | number;
  desc: string;
  icon: React.ReactNode;
  color: 'amber' | 'emerald' | 'blue';
}) {
  const colorMap = {
    amber: 'bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-100 dark:border-amber-500/20',
    emerald: 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-100 dark:border-emerald-500/20',
    blue: 'bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-100 dark:border-blue-500/20',
  };

  const colors = colorMap[color];

  return (
    <Card className="shadow-sm border-border/50">
      <CardContent className="pt-4">
        <div className="flex justify-between items-start mb-4">
          <div>
            <p className="text-muted-foreground font-medium mb-1 text-sm">{title}</p>
            <h3 className="text-3xl font-bold text-foreground tracking-tight">{value}</h3>
          </div>
          <div className={`p-3 rounded-2xl border ${colors}`}>
            {icon}
          </div>
        </div>
        <p className="text-sm text-muted-foreground font-medium">{desc}</p>
      </CardContent>
    </Card>
  );
}
