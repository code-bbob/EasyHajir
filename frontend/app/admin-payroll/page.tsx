'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api-client';
import { useAuth } from '@/lib/hooks/useAuth';
import { useFilters } from '@/hooks/useFilters';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatCurrency } from '@/lib/utils';
import { Search, Wallet, Users, TrendingUp, TrendingDown } from 'lucide-react';

type EmployeePayroll = {
  id: number;
  name: string;
  employee_code: string;
  due: number | null;
  is_hourly: boolean;
  hourly_rate: number | null;
  overtime_rate: number | null;
  branch?: { id: number; name: string } | null;
  department?: { id: number; name: string } | null;
};

export default function AdminPayrollPage() {
  const { isAuthenticated, loading: authLoading, user } = useAuth();
  const router = useRouter();
  const { selectedBranchId, selectedDepartmentId } = useFilters();

  const [employees, setEmployees] = useState<EmployeePayroll[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      router.push('/login');
    } else if (!authLoading && isAuthenticated && !user?.is_admin) {
      router.push('/employee-dashboard');
    }
  }, [authLoading, isAuthenticated, user, router]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.employees.listAllWithFilters(selectedBranchId, selectedDepartmentId);
      const items = Array.isArray(res?.results) ? res.results : [];
      setEmployees(
        items.map((e: any) => ({
          id: e.id,
          name: e.name,
          employee_code: e.employee_code,
          due: e.due ?? 0,
          is_hourly: e.is_hourly ?? false,
          hourly_rate: e.hourly_rate ?? null,
          overtime_rate: e.overtime_rate ?? null,
          branch: e.branch ?? null,
          department: e.department ?? null,
        }))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load employees');
    } finally {
      setLoading(false);
    }
  }, [selectedBranchId, selectedDepartmentId]);

  useEffect(() => {
    if (isAuthenticated && user?.is_admin) load();
  }, [isAuthenticated, user, load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.employee_code.toLowerCase().includes(q) ||
        (e.branch?.name || '').toLowerCase().includes(q) ||
        (e.department?.name || '').toLowerCase().includes(q)
    );
  }, [employees, search]);

  const totalDue = employees.reduce((sum, e) => sum + (e.due || 0), 0);
  const positiveDue = employees.filter((e) => (e.due || 0) > 0);
  const negativeDue = employees.filter((e) => (e.due || 0) < 0);
  const hourlyCount = employees.filter((e) => e.is_hourly).length;

  if (authLoading || loading) {
    return (
      <div className="flex-1 py-8 px-4 sm:px-6 lg:px-8 space-y-6 max-w-7xl mx-auto w-full">
        <Skeleton className="h-10 w-1/3 mb-6" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
        <Skeleton className="h-64 w-full mt-6" />
      </div>
    );
  }

  return (
    <div className="flex-1 py-8 px-4 sm:px-6 lg:px-8 space-y-8 w-full">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">Payroll</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Employee payroll overview — due balances, rates, and payment status.
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="Total Due"
          value={formatCurrency(totalDue)}
          desc="Amount owed to employees"
          icon={<Wallet className="h-5 w-5" />}
          color={totalDue >= 0 ? 'emerald' : 'red'}
        />
        <StatCard
          title="Owed"
          value={positiveDue.length}
          desc="Employees with positive due"
          icon={<TrendingUp className="h-5 w-5" />}
          color="blue"
        />
        <StatCard
          title="Overpaid"
          value={negativeDue.length}
          desc="Employees with negative due"
          icon={<TrendingDown className="h-5 w-5" />}
          color="amber"
        />
        <StatCard
          title="Hourly"
          value={hourlyCount}
          desc="Of {employees.length} employees"
          icon={<Users className="h-5 w-5" />}
          color="violet"
        />
      </div>

      <Card className="shadow-sm border-border/50">
        <CardHeader className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border-b border-border/60">
          <div>
            <CardTitle>Employee Payroll</CardTitle>
            <CardDescription>
              {filtered.length === employees.length
                ? `${employees.length} employee${employees.length === 1 ? '' : 's'}`
                : `${filtered.length} of ${employees.length} employees`}
            </CardDescription>
          </div>
          <div className="relative w-full lg:w-72">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, code, branch..."
              className="h-9 w-full rounded-md border border-input bg-background pl-8 pr-3 text-sm"
            />
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {filtered.length === 0 ? (
            <div className="flex min-h-[18rem] flex-col items-center justify-center gap-3 px-6 py-12 text-center">
              <Wallet className="h-10 w-10 text-muted-foreground/60" />
              <div>
                <h3 className="text-lg font-semibold">No employees found</h3>
                <p className="text-sm text-muted-foreground">
                  {search ? 'Try a different search term.' : 'No employees in this enterprise yet.'}
                </p>
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Employee</TableHead>
                    <TableHead>Branch</TableHead>
                    <TableHead>Department</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead className="text-right">Hourly Rate</TableHead>
                    <TableHead className="text-right">Due</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((emp) => (
                    <TableRow
                      key={emp.id}
                      className="transition-colors hover:bg-muted/50 cursor-pointer"
                      onClick={() => router.push(`/staff/${emp.id}`)}
                    >
                      <TableCell>
                        <div className="font-medium">{emp.name}</div>
                        <div className="text-xs text-muted-foreground">{emp.employee_code}</div>
                      </TableCell>
                      <TableCell>{emp.branch?.name || '—'}</TableCell>
                      <TableCell>{emp.department?.name || '—'}</TableCell>
                      <TableCell>
                        <Badge variant="secondary" className={emp.is_hourly ? 'bg-blue-50 text-blue-600 border-blue-200 dark:bg-blue-500/10 dark:text-blue-400' : 'bg-zinc-100 text-zinc-600 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400'}>
                          {emp.is_hourly ? 'Hourly' : 'Salaried'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm">
                        {emp.hourly_rate != null ? formatCurrency(emp.hourly_rate) : '—'}
                      </TableCell>
                      <TableCell className="text-right font-mono font-semibold">
                        <span className={(emp.due || 0) > 0 ? 'text-emerald-600 dark:text-emerald-400' : (emp.due || 0) < 0 ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground'}>
                          {formatCurrency(emp.due || 0)}
                        </span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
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
  color: 'amber' | 'emerald' | 'blue' | 'red' | 'violet';
}) {
  const colorMap = {
    amber: 'bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-100 dark:border-amber-500/20',
    emerald: 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-100 dark:border-emerald-500/20',
    blue: 'bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-100 dark:border-blue-500/20',
    red: 'bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400 border-red-100 dark:border-red-500/20',
    violet: 'bg-violet-50 dark:bg-violet-500/10 text-violet-600 dark:text-violet-400 border-violet-100 dark:border-violet-500/20',
  };

  const colors = colorMap[color];

  return (
    <Card className="shadow-sm border-border/50">
      <CardContent className="pt-4">
        <div className="flex justify-between items-start mb-4">
          <div>
            <p className="text-muted-foreground font-medium mb-1 text-sm">{title}</p>
            <h3 className="text-2xl font-bold text-foreground tracking-tight">{value}</h3>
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
