'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api-client';
import { useAuth } from '@/lib/hooks/useAuth';
import { useFilters } from '@/hooks/useFilters';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AttendanceDateFilter } from '@/components/AttendanceDateFilter';
import { TransactionFormDialog } from '@/components/TransactionFormDialog';
import { buildCsv, downloadCsv } from '@/lib/report-export';
import { formatCurrency } from '@/lib/utils';
import { ArrowRight, Users, Wallet, TrendingUp, ReceiptText, Loader, Plus, Trash2 } from 'lucide-react';

type TransactionRow = {
  id: number;
  employee: { id: number; name: string; employee_code: string; due?: number | null };
  amount: number;
  date: string;
  date_ad: string;
  date_bs: string | null;
  desc?: string | null;
  branch?: { id: number; name: string } | null;
  department?: { id: number; name: string } | null;
  running_balance?: number | null;
};

type TransactionPageResponse = {
  employee?: { id: number; name: string; employee_code: string; due?: number | null } | null;
  start_date?: string | null;
  end_date?: string | null;
  summary?: {
    opening_balance: number;
    total_amount: number;
    closing_balance: number;
    transaction_count: number;
    employee_count: number;
  };
  transactions?: TransactionRow[];
  count?: number;
  next?: string | null;
  previous?: string | null;
};

function getCurrentMonthBounds() {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 2);
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  };
}

export default function TransactionsPage() {
  const { isAuthenticated, loading: authLoading } = useAuth();
  const router = useRouter();
  const { selectedBranchId, selectedDepartmentId } = useFilters();
  const monthBounds = useMemo(() => getCurrentMonthBounds(), []);

  const [dateFormat, setDateFormat] = useState<'ad' | 'bs'>('ad');
  const [startDate, setStartDate] = useState(monthBounds.startDate);
  const [endDate, setEndDate] = useState(monthBounds.endDate);
  const [employeeId, setEmployeeId] = useState<string>('');
  const [employees, setEmployees] = useState<{ id: number; name: string; employee_code: string }[]>([]);
  const [employeesLoading, setEmployeesLoading] = useState(false);
  const [data, setData] = useState<TransactionPageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);
  const [transactionFormOpen, setTransactionFormOpen] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState<number | null>(null);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      router.push('/login');
    }
  }, [authLoading, isAuthenticated, router]);

  // Load employees for the dropdown filter (respecting sidebar filters)
  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;

    const loadEmployees = async () => {
      try {
        setEmployeesLoading(true);
        const response = await apiClient.employees.listAllWithFilters(selectedBranchId, selectedDepartmentId);
        if (cancelled) return;
        const results = Array.isArray(response?.results) ? response.results : [];
        setEmployees(results.map((employee: { id: number; name: string; employee_code: string }) => ({
          id: employee.id,
          name: employee.name,
          employee_code: employee.employee_code,
        })));
      } catch {
        if (!cancelled) setEmployees([]);
      } finally {
        if (!cancelled) setEmployeesLoading(false);
      }
    };

    loadEmployees();

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, selectedBranchId, selectedDepartmentId]);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;

    const loadTransactions = async () => {
      try {
        setLoading(true);
        setError(null);
        const response = await apiClient.transactions.list({
          employeeId: employeeId ? Number(employeeId) : null,
          branchId: selectedBranchId,
          departmentId: selectedDepartmentId,
          startDate,
          endDate,
          dateFormat,
          page: currentPage,
        });
        if (!cancelled) {
          setData(response as TransactionPageResponse);
        }
      } catch (err) {
        if (!cancelled) {
          setData(null);
          setError(err instanceof Error ? err.message : 'Failed to load transactions');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadTransactions();

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, employeeId, selectedBranchId, selectedDepartmentId, startDate, endDate, dateFormat, currentPage, refreshKey]);

  const rows = data?.transactions || [];
  const summary = data?.summary;
  const totalPages = Math.max(1, Math.ceil((data?.count || 0) / 30));

  const handleDeleteTransaction = async (transactionId: number) => {
    if (!confirm('Delete this transaction? The employee\'s due will be restored accordingly.')) return;
    setDeleteLoading(transactionId);
    try {
      await apiClient.transactions.delete(transactionId);
      setRefreshKey((key) => key + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete transaction');
    } finally {
      setDeleteLoading(null);
    }
  };

  const handleExportCsv = () => {
    if (!rows.length) return;

    const csv = buildCsv([
      ['Date', 'Employee', 'Code', 'Branch', 'Department', 'Description', 'Amount', 'Running Balance'],
      ...rows.map((row) => [
        dateFormat === 'bs' ? (row.date_bs || row.date) : row.date_ad || row.date,
        row.employee.name,
        row.employee.employee_code,
        row.branch?.name || '',
        row.department?.name || '',
        row.desc || '',
        Number(row.amount || 0).toFixed(2),
        Number(row.running_balance || 0).toFixed(2),
      ]),
    ]);

    downloadCsv(`transactions-${startDate}-to-${endDate}.csv`, csv);
  };

  return (
    <div className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-3">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-3xl">
              Employee transactions & dues.
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              Review posted hourly transactions, running balances, and outstanding dues across your staff.
            </p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:min-w-[24rem]">
          <Button
            className="justify-center gap-2 rounded-2xl"
            onClick={() => {
              setCurrentPage(1);
              setStartDate(monthBounds.startDate);
              setEndDate(monthBounds.endDate);
              setEmployeeId('');
            }}
          >
            <ArrowRight className="h-4 w-4" />
            This month
          </Button>
          <Button
            variant="outline"
            className="justify-center gap-2 rounded-2xl"
            onClick={() => {
              setCurrentPage(1);
              setStartDate('');
              setEndDate('');
            }}
          >
            <TrendingUp className="h-4 w-4" />
            All time
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Card className="rounded-3xl border-border/60 shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Total due</CardTitle>
            <Wallet className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-semibold tracking-tight">{formatCurrency(summary?.closing_balance)}</div>
            <p className="mt-1 text-xs text-muted-foreground">Cumulative across the filtered staff</p>
          </CardContent>
        </Card>

        <Card className="rounded-3xl border-border/60 shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Posted in range</CardTitle>
            <TrendingUp className="h-4 w-4 text-emerald-500" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-semibold tracking-tight">{formatCurrency(summary?.total_amount)}</div>
            <p className="mt-1 text-xs text-muted-foreground">
              {summary?.transaction_count ?? 0} transactions
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-3xl border-border/60 shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Opening balance</CardTitle>
            <ReceiptText className="h-4 w-4 text-sky-500" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-semibold tracking-tight">{formatCurrency(summary?.opening_balance)}</div>
            <p className="mt-1 text-xs text-muted-foreground">Carried in before the selected range</p>
          </CardContent>
        </Card>

        <Card className="rounded-3xl border-border/60 shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Employees</CardTitle>
            <Users className="h-4 w-4 text-amber-500" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-semibold tracking-tight">{summary?.employee_count ?? 0}</div>
            <p className="mt-1 text-xs text-muted-foreground">Staff with transactions in range</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <AttendanceDateFilter
            mode="range"
            initialDateFormat={dateFormat}
            initialStartDate={startDate}
            initialEndDate={endDate}
            applyLabel="Apply"
            onApply={({ startDate: nextStart, endDate: nextEnd, dateFormat: nextFormat }) => {
              setStartDate(nextStart);
              setEndDate(nextEnd);
              setDateFormat(nextFormat);
              setCurrentPage(1);
            }}
          />
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium text-muted-foreground">Employee</label>
          <select
            className="h-11 w-full rounded-2xl border border-input bg-background px-3 text-sm"
            value={employeeId}
            onChange={(event) => {
              setEmployeeId(event.target.value);
              setCurrentPage(1);
            }}
          >
            <option value="">All employees</option>
            {employeesLoading && <option disabled>Loading…</option>}
            {employees.map((employee) => (
              <option key={employee.id} value={employee.id}>
                {employee.name} ({employee.employee_code})
              </option>
            ))}
          </select>
        </div>
      </div>

      <Card className="rounded-3xl border-border/60 shadow-sm">
        <CardHeader className="space-y-4 border-b border-border/60">
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <CardTitle className="text-xl">Transactions</CardTitle>
              <CardDescription>
                Each row reflects the posted amount and the running balance of that employee at that date.
              </CardDescription>
            </div>
            <Button
              onClick={() => setTransactionFormOpen(true)}
              className="rounded-2xl gap-2 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              New Transaction
            </Button>
            <Button
              variant="outline"
              onClick={handleExportCsv}
              disabled={!rows.length || loading}
              className="rounded-2xl gap-2 whitespace-nowrap"
            >
              {loading ? (
                <>
                  <Loader className="h-4 w-4 animate-spin" />
                  Loading...
                </>
              ) : (
                'Export CSV'
              )}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="space-y-2 p-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : rows.length === 0 ? (
            <div className="flex min-h-[18rem] flex-col items-center justify-center gap-3 px-6 py-12 text-center">
              <Wallet className="h-10 w-10 text-muted-foreground/60" />
              <div>
                <h3 className="text-lg font-semibold">No transactions found</h3>
                <p className="text-sm text-muted-foreground">
                  Try widening the date range, clearing the employee filter, or checking the sidebar selection.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="overflow-x-auto px-2">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/30 hover:bg-muted/30">
                      <TableHead>Date</TableHead>
                      <TableHead>Employee</TableHead>
                      <TableHead>Branch</TableHead>
                      <TableHead>Department</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead className="text-right">Running Balance</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((row) => (
                      <TableRow key={row.id} className="cursor-pointer transition-colors hover:bg-primary/5">
                        <TableCell className="whitespace-nowrap">
                          {dateFormat === 'bs' ? (row.date_bs || row.date) : row.date_ad || row.date}
                        </TableCell>
                        <TableCell>
                          <button
                            className="font-medium text-foreground hover:underline"
                            onClick={() => router.push(`/staff/${row.employee.id}`)}
                          >
                            {row.employee.name}
                          </button>
                          <div className="text-xs text-muted-foreground">{row.employee.employee_code}</div>
                        </TableCell>
                        <TableCell>{row.branch?.name || '—'}</TableCell>
                        <TableCell>{row.department?.name || '—'}</TableCell>
                        <TableCell>{row.desc || '—'}</TableCell>
                        <TableCell className="text-right font-medium">{formatCurrency(row.amount)}</TableCell>
                        <TableCell className="text-right">{formatCurrency(row.running_balance)}</TableCell>
                        <TableCell className="text-right">
                          <button
                            className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                            title="Delete transaction"
                            disabled={deleteLoading === row.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteTransaction(row.id);
                            }}
                          >
                            {deleteLoading === row.id ? (
                              <Loader className="h-4 w-4 animate-spin" />
                            ) : (
                              <Trash2 className="h-4 w-4" />
                            )}
                          </button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <div className="flex items-center justify-between gap-4 border-t border-border/60 px-6 py-4">
                <div className="text-sm text-muted-foreground">
                  {data?.count ? `Showing ${rows.length} of ${data.count} results` : `${rows.length} results`}
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
                    disabled={currentPage === 1 || loading}
                    className="rounded-full"
                  >
                    Previous
                  </Button>
                  <div className="flex items-center gap-1">
                    <span className="text-sm font-medium">
                      Page {currentPage} of {totalPages}
                    </span>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
                    disabled={currentPage === totalPages || loading}
                    className="rounded-full"
                  >
                    Next
                  </Button>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {transactionFormOpen && (
        <TransactionFormDialog
          isOpen
          onClose={() => setTransactionFormOpen(false)}
          onSuccess={() => {
            setCurrentPage(1);
            setRefreshKey((key) => key + 1);
          }}
          employees={employees}
          dateFormat={dateFormat}
        />
      )}
    </div>
  );
}
