'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api-client';
import { useAuth } from '@/lib/hooks/useAuth';
import { useDateFormatPreference } from '@/hooks/use-date-format';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { AdCalendar } from '@/components/ad-calendar';
import { NepaliBSCalendar } from '@/components/nepali-bs-calendar';
import { getInitialCalendarSelection, type CalendarSelection } from '@/lib/calendar-sync';
import { cn, formatCurrency } from '@/lib/utils';
import {
  CalendarDays,
  CalendarPlus,
  Check,
  ClipboardList,
  Loader,
  Plus,
  Search,
  X,
} from 'lucide-react';

type LeaveType = {
  id: number;
  name: string;
  code: string;
  active: boolean;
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

type LeaveEmployee = {
  id: number;
  name: string;
  employee_code: string;
};

const STATUS_STYLES: Record<LeaveRequestItem['status'], string> = {
  pending: 'bg-amber-50 text-amber-600 border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/20',
  approved: 'bg-emerald-50 text-emerald-600 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/20',
  rejected: 'bg-red-50 text-red-600 border-red-200 dark:bg-red-500/10 dark:text-red-400 dark:border-red-500/20',
  cancelled: 'bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700',
};

const DURATION_LABELS: Record<string, string> = {
  full: 'Full day',
  am: 'First half',
  pm: 'Second half',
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
          'w-full justify-between gap-3 rounded-xl border-border/60 bg-background px-3 text-left text-sm font-normal shadow-sm transition-all hover:border-primary/40 hover:bg-muted/10',
          !value && 'text-muted-foreground'
        )}
      >
        <span className="truncate text-sm py-2 font-medium leading-none text-foreground">{value || placeholder}</span>
        <CalendarDays className="size-4 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 rounded-2xl border-border/70 p-2 shadow-lg">
        {dateFormat === 'ad' ? (
          <AdCalendar
            selectedDate={selection.ad}
            onDateSelect={(nextSelection) => {
              onSelectionChange(nextSelection);
              setOpen(false);
            }}
          />
        ) : (
          <NepaliBSCalendar
            selectedDate={selection.bs}
            onDateSelect={(nextSelection) => {
              onSelectionChange(nextSelection);
              setOpen(false);
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

export default function LeavePage() {
  const { user, loading: authLoading, isAuthenticated } = useAuth();
  const router = useRouter();
  const { dateFormat } = useDateFormatPreference();

  const isAdmin = Boolean(user?.is_admin);
  const [year, setYear] = useState(new Date().getFullYear());

  const [employees, setEmployees] = useState<LeaveEmployee[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<{ id: number; name: string; code: string; active: boolean; default_days: number }[]>([]);
  const [requests, setRequests] = useState<LeaveRequestItem[]>([]);
  const [adminBalances, setAdminBalances] = useState<LeaveBalance[]>([]);

  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [typesRes, reqsRes, balsRes] = await Promise.all([
        apiClient.leave.types(),
        apiClient.leave.adminRequests({ year, status: statusFilter || undefined }),
        apiClient.leave.adminBalances({ year }),
      ]);
      setLeaveTypes(typesRes.leave_types || []);
      setRequests(reqsRes.requests || []);
      setAdminBalances(balsRes.balances || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [year, statusFilter]);

  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated) {
      router.push('/login');
      return;
    }
    if (!isAdmin) return;
    load();
  }, [authLoading, isAuthenticated, isAdmin, load, router]);

  const loadEmployees = useCallback(async () => {
    try {
      const res = await apiClient.employees.listAllWithFilters();
      const items = Array.isArray(res?.results) ? res.results : [];
      const mapped: LeaveEmployee[] = items
        .map((e: any) => ({ id: e.id, name: e.name, employee_code: e.employee_code }))
        .sort((a, b) => a.name.localeCompare(b.name));
      setEmployees(mapped);
    } catch (err) {
      console.error('Failed to load employees', err);
    }
  }, []);

  useEffect(() => {
    if (isAdmin) loadEmployees();
  }, [isAdmin, loadEmployees]);

  // New request form state
  const [formFormat, setFormFormat] = useState<'ad' | 'bs'>(dateFormat);
  const [startSel, setStartSel] = useState<CalendarSelection>(() => getInitialCalendarSelection());
  const [endSel, setEndSel] = useState<CalendarSelection>(() => getInitialCalendarSelection());
  const [form, setForm] = useState({
    employee_id: '',
    leave_type_id: '',
    leave_duration: 'full' as 'full' | 'am' | 'pm',
    reason: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const submitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.employee_id || !form.leave_type_id || !startSel[formFormat]) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await apiClient.leave.submit({
        employee_id: Number(form.employee_id),
        leave_type_id: Number(form.leave_type_id),
        start_date: startSel[formFormat],
        end_date: endSel[formFormat] || startSel[formFormat],
        leave_duration: form.leave_duration,
        reason: form.reason,
      });
      setForm({ employee_id: '', leave_type_id: '', leave_duration: 'full', reason: '' });
      const today = getInitialCalendarSelection();
      setStartSel(today);
      setEndSel(today);
      await load();
    } catch (err: any) {
      const detail = err?.response?.data?.error || err?.message || 'Failed to create leave request';
      setSubmitError(typeof detail === 'string' ? detail : JSON.stringify(detail));
    } finally {
      setSubmitting(false);
    }
  };

  const runAction = async (requestId: number, action: 'approve' | 'reject' | 'cancel', reason?: string) => {
    setActionLoading(true);
    setError(null);
    try {
      await apiClient.leave.action(requestId, { action, reason });
      await load();
    } catch (err: any) {
      const detail = err?.response?.data?.error || err?.message || 'Action failed';
      setError(detail);
    } finally {
      setActionLoading(false);
    }
  };

  // Bulk balance adjustment
  const [adjustForm, setAdjustForm] = useState({
    employee_ids: [] as number[],
    leave_type_id: '',
    year: new Date().getFullYear(),
    allocated_days: 0,
  });
  const [adjustError, setAdjustError] = useState<string | null>(null);
  const [adjustSuccess, setAdjustSuccess] = useState<string | null>(null);
  const [employeeSearch, setEmployeeSearch] = useState('');

  const adjustBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (adjustForm.employee_ids.length === 0 || !adjustForm.leave_type_id) return;
    setAdjustError(null);
    setAdjustSuccess(null);
    try {
      const res = await apiClient.leave.bulkAdjustBalance({
        employee_ids: adjustForm.employee_ids,
        leave_type_id: Number(adjustForm.leave_type_id),
        year: Number(adjustForm.year),
        allocated_days: Number(adjustForm.allocated_days),
      });
      setAdjustSuccess(res?.message || 'Allocation updated');
      setAdjustForm((prev) => ({ ...prev, employee_ids: [] }));
      setEmployeeSearch('');
      await load();
    } catch (err: any) {
      const detail = err?.response?.data?.error || err?.message || 'Failed to adjust balance';
      setAdjustError(detail);
    }
  };

  const toggleEmployee = (id: number) => {
    setAdjustForm((prev) => ({
      ...prev,
      employee_ids: prev.employee_ids.includes(id)
        ? prev.employee_ids.filter((eid) => eid !== id)
        : [...prev.employee_ids, id],
    }));
  };

  const selectAllFiltered = () => {
    const q = employeeSearch.trim().toLowerCase();
    const matching = employees
      .filter((e) => !q || e.name.toLowerCase().includes(q) || e.employee_code.toLowerCase().includes(q))
      .map((e) => e.id);
    setAdjustForm((prev) => ({ ...prev, employee_ids: matching }));
  };

  const clearEmployeeSelection = () => {
    setAdjustForm((prev) => ({ ...prev, employee_ids: [] }));
    setEmployeeSearch('');
  };

  const filteredEmployeesForAdjust = useMemo(() => {
    const q = employeeSearch.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter(
      (e) => e.name.toLowerCase().includes(q) || e.employee_code.toLowerCase().includes(q)
    );
  }, [employees, employeeSearch]);

  const pendingCount = requests.filter((r) => r.status === 'pending').length;

  // Balance search & pagination
  const [balanceSearch, setBalanceSearch] = useState('');
  const [balanceTypeFilter, setBalanceTypeFilter] = useState('');
  const [balancePage, setBalancePage] = useState(1);
  const BALANCE_PAGE_SIZE = 20;

  const activeLeaveTypes = useMemo(() => leaveTypes.filter((t) => t.active), [leaveTypes]);

  const formatToggle = (
    <div className="inline-flex w-fit rounded-full border border-border/60 bg-muted/30 p-1 shadow-sm">
      <Button
        type="button"
        size="sm"
        variant={formFormat === 'ad' ? 'default' : 'ghost'}
        onClick={() => setFormFormat('ad')}
        className={cn('h-8 rounded-full px-3 text-xs font-medium', formFormat !== 'ad' && 'text-muted-foreground')}
      >
        AD
      </Button>
      <Button
        type="button"
        size="sm"
        variant={formFormat === 'bs' ? 'default' : 'ghost'}
        onClick={() => setFormFormat('bs')}
        className={cn('h-8 rounded-full px-3 text-xs font-medium', formFormat !== 'bs' && 'text-muted-foreground')}
      >
        BS
      </Button>
    </div>
  );

  if (authLoading || (loading && !error)) {
    return (
      <div className="p-6 space-y-6">
        <Skeleton className="h-9 w-48" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  if (isAuthenticated && !isAdmin) {
    return (
      <div className="p-6">
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-500/10 dark:text-amber-400">
          Leave management is restricted to administrators. Please contact your admin.
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Leave Management</h1>
          <p className="text-muted-foreground">Create, approve and track employee leave. Everything is managed by the admin.</p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-sm text-muted-foreground">Year</label>
          <input
            type="number"
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="w-24 rounded-md border border-input bg-background px-3 py-1.5 text-sm"
          />
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-500/10 dark:text-red-400">
          {error}
        </div>
      )}

      {/* New leave request (admin creates on behalf of an employee) */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CalendarPlus className="size-5" /> New Leave Request
          </CardTitle>
          <CardDescription>
            Only working days are deducted from the balance. Weekends and holidays are free. Dates can be entered in AD or BS.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submitRequest} className="space-y-4">
            {submitError && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-500/10 dark:text-red-400">
                {submitError}
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Employee *</label>
                <select
                  required
                  value={form.employee_id}
                  onChange={(e) => setForm({ ...form, employee_id: e.target.value })}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="">Select employee</option>
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name} ({emp.employee_code})
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Leave type *</label>
                <select
                  required
                  value={form.leave_type_id}
                  onChange={(e) => setForm({ ...form, leave_type_id: e.target.value })}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="">Select leave type</option>
                  {activeLeaveTypes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.code || t.id})
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Duration</label>
                <select
                  value={form.leave_duration}
                  onChange={(e) => setForm({ ...form, leave_duration: e.target.value as any })}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="full">Full day</option>
                  <option value="am">First half</option>
                  <option value="pm">Second half</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-sm mr-4 font-medium">Format</label>
                {formatToggle}
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Start date *</label>
                <LeaveDateField
                  placeholder={formFormat === 'bs' ? 'Select BS start date' : 'Select AD start date'}
                  selection={startSel}
                  dateFormat={formFormat}
                  onSelectionChange={(sel) => {
                    setStartSel(sel);
                    setEndSel(sel);
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">End date</label>
                <LeaveDateField
                  placeholder="Same as start date"
                  selection={endSel}
                  dateFormat={formFormat}
                  onSelectionChange={setEndSel}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Reason</label>
              <textarea
                rows={2}
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              />
            </div>
            <Button type="submit" disabled={submitting || !form.employee_id || !form.leave_type_id || !startSel[formFormat]}>
              {submitting ? <Loader className="size-4 animate-spin" /> : <Plus className="size-4" />}
              Create Request
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* All requests */}
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <span className="flex items-center gap-2">
              <ClipboardList className="size-5" /> Leave Requests
              {pendingCount > 0 && <Badge className="bg-amber-500 text-white">{pendingCount} pending</Badge>}
            </span>
            <div className="flex items-center gap-2">
              <label className="text-sm text-muted-foreground">Status</label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-36 rounded-md border border-input bg-background px-3 py-1.5 text-sm"
              >
                <option value="">All</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <LeaveRequestsTable
            requests={requests}
            emptyText="No leave requests for this year."
            renderActions={(r) =>
              r.status === 'pending' ? (
                <div className="flex items-center justify-end gap-2">
                  <Button size="sm" disabled={actionLoading} onClick={() => runAction(r.id, 'approve')}>
                    <Check className="size-4" /> Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={actionLoading}
                    onClick={() => {
                      const reason = window.prompt('Rejection reason (optional):') ?? '';
                      void runAction(r.id, 'reject', reason || undefined);
                    }}
                  >
                    <X className="size-4" /> Reject
                  </Button>
                  <Button size="sm" variant="ghost" disabled={actionLoading} onClick={() => runAction(r.id, 'cancel')}>
                    Cancel
                  </Button>
                </div>
              ) : r.status === 'approved' ? (
                <div className="flex items-center justify-end gap-2">
                  <Button size="sm" variant="ghost" disabled={actionLoading} onClick={() => runAction(r.id, 'cancel')}>
                    Cancel
                  </Button>
                </div>
              ) : (
                <Badge variant="secondary" className={STATUS_STYLES[r.status]}>
                  {r.status}
                </Badge>
              )
            }
          />
        </CardContent>
      </Card>

      {/* Balances */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Bulk Allocate</CardTitle>
            <CardDescription>Allocate leave days to multiple employees at once.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={adjustBalance} className="space-y-4">
              {adjustError && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-500/10 dark:text-red-400">
                  {adjustError}
                </div>
              )}
              {adjustSuccess && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-500/10 dark:text-emerald-400">
                  {adjustSuccess}
                </div>
              )}
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Leave type *</label>
                <select
                  required
                  value={adjustForm.leave_type_id}
                  onChange={(e) => setAdjustForm({ ...adjustForm, leave_type_id: e.target.value })}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="">Select type</option>
                  {activeLeaveTypes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} (default: {t.default_days || 0}d)
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-sm font-medium">Year</label>
                  <input
                    type="number"
                    value={adjustForm.year}
                    onChange={(e) => setAdjustForm({ ...adjustForm, year: Number(e.target.value) })}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium">Allocated days</label>
                  <input
                    type="number"
                    step="0.5"
                    value={adjustForm.allocated_days}
                    onChange={(e) => setAdjustForm({ ...adjustForm, allocated_days: Number(e.target.value) })}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  />
                </div>
              </div>

              {/* Employee multi-select */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-medium">
                    Employees *{adjustForm.employee_ids.length > 0 && ` (${adjustForm.employee_ids.length} selected)`}
                  </label>
                  <div className="flex gap-1">
                    <Button type="button" variant="ghost" size="sm" className="h-6 text-xs" onClick={selectAllFiltered}>
                      Select all
                    </Button>
                    {adjustForm.employee_ids.length > 0 && (
                      <Button type="button" variant="ghost" size="sm" className="h-6 text-xs" onClick={clearEmployeeSelection}>
                        Clear
                      </Button>
                    )}
                  </div>
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <input
                    value={employeeSearch}
                    onChange={(e) => setEmployeeSearch(e.target.value)}
                    placeholder="Search employees..."
                    className="h-9 w-full rounded-md border border-input bg-background pl-8 pr-3 text-sm"
                  />
                </div>
                <div className="max-h-48 overflow-y-auto rounded-md border border-input bg-background text-sm">
                  {filteredEmployeesForAdjust.length === 0 ? (
                    <div className="px-3 py-4 text-center text-muted-foreground">No employees found</div>
                  ) : (
                    filteredEmployeesForAdjust.map((emp) => (
                      <label
                        key={emp.id}
                        className="flex cursor-pointer items-center gap-2 px-3 py-1.5 hover:bg-muted/50 transition-colors"
                      >
                        <input
                          type="checkbox"
                          checked={adjustForm.employee_ids.includes(emp.id)}
                          onChange={() => toggleEmployee(emp.id)}
                          className="size-3.5 rounded border-input"
                        />
                        <span className="font-medium">{emp.name}</span>
                        <span className="text-xs text-muted-foreground">({emp.employee_code})</span>
                      </label>
                    ))
                  )}
                </div>
              </div>

              <Button type="submit" disabled={actionLoading || adjustForm.employee_ids.length === 0 || !adjustForm.leave_type_id}>
                <Check className="size-4" /> Allocate to {adjustForm.employee_ids.length || 0} employee(s)
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <span>Balances</span>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <input
                    value={balanceSearch}
                    onChange={(e) => { setBalanceSearch(e.target.value); setBalancePage(1); }}
                    placeholder="Search employee..."
                    className="h-8 w-full rounded-md border border-input bg-background pl-8 pr-3 text-sm"
                  />
                </div>
                <select
                  value={balanceTypeFilter}
                  onChange={(e) => { setBalanceTypeFilter(e.target.value); setBalancePage(1); }}
                  className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                >
                  <option value="">All types</option>
                  {leaveTypes.map((t) => (
                    <option key={t.id} value={String(t.id)}>{t.name}</option>
                  ))}
                </select>
              </div>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <LeaveBalancesTable
              balances={adminBalances}
              search={balanceSearch}
              typeFilter={balanceTypeFilter}
              page={balancePage}
              onPageChange={setBalancePage}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function LeaveRequestsTable({
  requests,
  emptyText,
  renderActions,
}: {
  requests: LeaveRequestItem[];
  emptyText: string;
  renderActions: (r: LeaveRequestItem) => React.ReactNode;
}) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Employee</TableHead>
            <TableHead>Type</TableHead>
            <TableHead>Dates</TableHead>
            <TableHead>Duration</TableHead>
            <TableHead>Days</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Pay</TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {requests.length === 0 ? (
            <TableRow>
              <TableCell colSpan={8} className="text-center py-10 text-muted-foreground">
                {emptyText}
              </TableCell>
            </TableRow>
          ) : (
            requests.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="font-medium">{r.employee.name}</TableCell>
                <TableCell>{r.leave_type.name}</TableCell>
                <TableCell>
                  <div className="text-sm">
                    {r.start_date} → {r.end_date}
                    {r.start_date_bs && (
                      <div className="text-xs text-muted-foreground font-mono">
                        {r.start_date_bs} → {r.end_date_bs}
                      </div>
                    )}
                  </div>
                </TableCell>
                <TableCell>{DURATION_LABELS[r.leave_duration]}</TableCell>
                <TableCell className="font-mono">{r.days}</TableCell>
                <TableCell>
                  <Badge variant="secondary" className={STATUS_STYLES[r.status]}>
                    {r.status}
                  </Badge>
                </TableCell>
                <TableCell className="text-right">
                  {typeof r.leave_paid_amount === 'number' ? (
                    <span className="font-mono font-semibold text-emerald-600">{formatCurrency(r.leave_paid_amount)}</span>
                  ) : (
                    <span className="text-muted-foreground/50">—</span>
                  )}
                </TableCell>
                <TableCell className="text-right">{renderActions(r)}</TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}

function LeaveBalancesTable({
  balances,
  search,
  typeFilter,
  page,
  onPageChange,
}: {
  balances: LeaveBalance[];
  search: string;
  typeFilter: string;
  page: number;
  onPageChange: (page: number) => void;
}) {
  const PAGE_SIZE = 20;

  const filtered = useMemo(() => {
    let result = balances;
    const q = search.trim().toLowerCase();
    if (q) {
      result = result.filter(
        (b) =>
          b.employee.name.toLowerCase().includes(q) ||
          b.employee.employee_code.toLowerCase().includes(q)
      );
    }
    if (typeFilter) {
      result = result.filter((b) => String(b.leave_type.id) === typeFilter);
    }
    return result;
  }, [balances, search, typeFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  return (
    <div className="space-y-3">
      <div className="text-xs text-muted-foreground">
        {filtered.length === balances.length
          ? `${balances.length} balances`
          : `${filtered.length} of ${balances.length} balances`}
      </div>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Employee</TableHead>
              <TableHead>Leave Type</TableHead>
              <TableHead className="text-right">Allocated</TableHead>
              <TableHead className="text-right">Used</TableHead>
              <TableHead className="text-right">Available</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paged.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="text-center py-10 text-muted-foreground">
                  {balances.length === 0 ? 'No balances for this year.' : 'No matching balances.'}
                </TableCell>
              </TableRow>
            ) : (
              paged.map((b) => (
                <TableRow key={b.id}>
                  <TableCell className="font-medium">
                    {b.employee.name}
                    <span className="ml-2 font-mono text-xs text-muted-foreground">{b.employee.employee_code}</span>
                  </TableCell>
                  <TableCell>{b.leave_type.name}</TableCell>
                  <TableCell className="text-right font-mono">{b.allocated_days}</TableCell>
                  <TableCell className="text-right font-mono">{b.used_days}</TableCell>
                  <TableCell className="text-right font-mono font-semibold">{b.available_days}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">
            Page {safePage} of {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={safePage <= 1}
              onClick={() => onPageChange(safePage - 1)}
              className="rounded-full"
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={safePage >= totalPages}
              onClick={() => onPageChange(safePage + 1)}
              className="rounded-full"
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
