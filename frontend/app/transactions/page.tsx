'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { apiClient } from '@/lib/api-client';
import { useAuth } from '@/lib/hooks/useAuth';
import { useFilters } from '@/hooks/useFilters';
import { useDateFormatPreference, getDateFormatPreference } from '@/hooks/use-date-format';
import { getMonthToDateBounds } from '@/lib/date-utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AttendanceDateFilter } from '@/components/AttendanceDateFilter';
import { TransactionFormDialog } from '@/components/TransactionFormDialog';
import { buildCsv, downloadCsv } from '@/lib/report-export';
import { formatCurrency } from '@/lib/utils';
import { Calendar, History, ReceiptText, Loader, Plus, Trash2 } from 'lucide-react';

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
  transactions?: TransactionRow[];
  count?: number;
  next?: string | null;
  previous?: string | null;
};

export default function TransactionsPage() {
  const { isAuthenticated, loading: authLoading, user } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { selectedBranchId, selectedDepartmentId } = useFilters();
  const { dateFormat: prefDateFormat, loading: datePrefLoading } = useDateFormatPreference();
  const initialFormat = useMemo(() => getDateFormatPreference(), []);

  const [dateFormat, setDateFormat] = useState<'ad' | 'bs'>(initialFormat);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [rangeInitialized, setRangeInitialized] = useState(false);
  const [employeeId, setEmployeeId] = useState<string>(() => searchParams.get('employee') ?? '');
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
    } else if (!authLoading && isAuthenticated && !user?.is_admin) {
      router.push('/employee-dashboard');
    }
  }, [authLoading, isAuthenticated, user, router]);

  // Default range: first of the current month through today, in the
  // enterprise's preferred calendar (AD or BS). Applied during render once
  // the preference is known so the initial fetch uses the right bounds.
  if (!rangeInitialized && !datePrefLoading) {
    const bounds = getMonthToDateBounds(prefDateFormat);
    setDateFormat(prefDateFormat);
    setStartDate(bounds.startDate);
    setEndDate(bounds.endDate);
    setRangeInitialized(true);
  }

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
    if (!rangeInitialized) return;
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
  }, [isAuthenticated, employeeId, selectedBranchId, selectedDepartmentId, startDate, endDate, dateFormat, currentPage, refreshKey, rangeInitialized]);

  const rows = data?.transactions || [];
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
      ['Date', 'Employee', 'Code', 'Branch', 'Department', 'Description', 'Amount'],
      ...rows.map((row) => [
        dateFormat === 'bs' ? (row.date_bs || row.date) : row.date_ad || row.date,
        row.employee.name,
        row.employee.employee_code,
        row.branch?.name || '',
        row.department?.name || '',
        row.desc || '',
        Number(row.amount || 0).toFixed(2),
      ]),
    ]);

    downloadCsv(`transactions-${startDate}-to-${endDate}.csv`, csv);
  };

  return (
    <div className="flex-1 py-8 px-4 sm:px-6 lg:px-8 space-y-8 w-full">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">
            Transactions
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Posted hourly-pay transactions for the selected range.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={() => {
              const bounds = getMonthToDateBounds(dateFormat);
              setCurrentPage(1);
              setStartDate(bounds.startDate);
              setEndDate(bounds.endDate);
              setEmployeeId('');
            }}
          >
            <Calendar className="h-4 w-4" />
            This month
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setCurrentPage(1);
              setStartDate('');
              setEndDate('');
            }}
          >
            <History className="h-4 w-4" />
            All time
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1">
          {rangeInitialized && (
            <AttendanceDateFilter
              mode="range"
              initialDateFormat={dateFormat}
              initialStartDate={startDate}
              initialEndDate={endDate}
              applyLabel="Apply"
              controlsInline
              onApply={({ startDate: nextStart, endDate: nextEnd, dateFormat: nextFormat }) => {
                setStartDate(nextStart);
                setEndDate(nextEnd);
                setDateFormat(nextFormat);
                setCurrentPage(1);
              }}
            />
          )}
        </div>

        <Card className="w-full rounded-2xl border-border/60 shadow-sm lg:w-64 shrink-0">
          <CardContent className="pt-4">
            <div className="flex flex-col gap-2">
              <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground/80">Employee</label>
              <select
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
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
          </CardContent>
        </Card>
      </div>

      <Card className="shadow-sm border-border/50">
        <CardHeader className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border-b border-border/60">
          <div>
            <CardTitle>Transactions</CardTitle>
            <CardDescription>
              {data?.count ? `${data.count} transaction${data.count === 1 ? '' : 's'} in the selected range` : 'No transactions yet'}
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Button
              onClick={() => setTransactionFormOpen(true)}
              className="gap-2 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              New Transaction
            </Button>
            <Button
              variant="outline"
              onClick={handleExportCsv}
              disabled={!rows.length || loading}
              className="gap-2 whitespace-nowrap"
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
              <ReceiptText className="h-10 w-10 text-muted-foreground/60" />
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
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Employee</TableHead>
                      <TableHead>Branch</TableHead>
                      <TableHead>Department</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((row) => (
                      <TableRow key={row.id} className="transition-colors hover:bg-muted/50">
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
                        <TableCell className="text-right">
                          <button
                            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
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
                  >
                    Previous
                  </Button>
                  <span className="text-sm font-medium">
                    Page {currentPage} of {totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
                    disabled={currentPage === totalPages || loading}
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
