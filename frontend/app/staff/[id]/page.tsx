'use client';

import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useState, useEffect, useMemo, useCallback } from 'react';
import { ArrowLeft, Calendar, CalendarCheck, Clock, CheckCircle2, XCircle, AlertCircle, Wallet, Plus, Trash2, Loader } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiClient, type EnterpriseHierarchyItem } from '@/lib/api-client';
// import { getDateFormatPreference } from '@/hooks/use-date-format';
import { useDateFormatPreference, getDateFormatPreference } from '@/hooks/use-date-format';
import { getMonthToDateBounds } from '@/lib/date-utils';
import { AttendanceDateFilter } from '@/components/AttendanceDateFilter';
import { TransactionFormDialog } from '@/components/TransactionFormDialog';
import { buildCsv, downloadCsv } from '@/lib/report-export';
import { buildStaffAttendancePdf } from '@/lib/pdf-export';
import { formatCurrency } from '@/lib/utils';

interface EmployeeDetail {
  id: number;
  name: string;
  employee_code: string;
  email: string;
  phone?: string;
  phone_number?: string;
  address?: string;
  dob?: string;
  date_of_birth?: string;
  department?: {
    id: number;
    name: string;
  };
  branch?: {
    id: number;
    name: string;
  };
  enterprise?: {
    id: number;
    name: string;
  };
  is_active: boolean;
  arrival_time?: string;
  departure_time?: string;
  is_hourly?: boolean;
  hourly_rate?: number | null;
  due?: number | null;
  user?: {
    is_superuser?: boolean;
    is_admin?: boolean;
  };
}

interface AttendanceDayReport {
  attendance_date: string;
  attendance_date_ad?: string;
  attendance_date_bs?: string;
  present?: boolean;
  is_working_day?: boolean;
  holiday?: string | null;
  first_check_in?: string | null;
  last_check_out?: string | null;
  break_in?: string | null;
  break_out?: string | null;
  break_sessions?: Array<{
    break_out?: string | null;
    break_in?: string | null;
  }>;
  late_seconds?: number;
  early_seconds?: number;
  worked_hours?: number;
}

interface MonthlyAttendanceReport {
  rows?: Array<{ employee?: { id: number; name: string; employee_code: string }; days?: AttendanceDayReport[] }>;
}

interface TransactionRow {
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
}

interface TransactionStatement {
  employee?: {
    id: number;
    name: string;
    employee_code: string;
    due?: number | null;
    is_hourly?: boolean;
    hourly_rate?: number | null;
  } | null;
  start_date?: string | null;
  end_date?: string | null;
  summary?: {
    opening_balance: number;
    total_amount: number;
    closing_balance: number;
    transaction_count: number;
  };
  transactions?: TransactionRow[];
  count?: number;
}

function formatDateLabel(day: AttendanceDayReport, dateFormat: 'ad' | 'bs') {
  if (dateFormat === 'bs') {
    return day.attendance_date_bs || day.attendance_date || '-';
  }
  return day.attendance_date_ad || day.attendance_date || '-';
}

function formatTimeLabel(value?: string | null) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

function secondsToMinutesLabel(seconds?: number | null) {
  const value = Number(seconds || 0);
  if (!value) return '-';
  return `${(value / 60).toFixed(1)} min`;
}

function formatBreakSessionLabel(day: AttendanceDayReport, key: 'break_in' | 'break_out') {
  const directValue = day[key];
  if (directValue) {
    return formatTimeLabel(directValue);
  }

  const sessionValues = (day.break_sessions || [])
    .map((session) => session?.[key])
    .filter((value): value is string => Boolean(value))
    .map((value) => formatTimeLabel(value))
    .filter((value) => value !== '-');

  if (sessionValues.length === 0) {
    return '-';
  }

  return sessionValues.join(', ');
}

export default function StaffDetailPage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const staffId = Number(params.id);
  const { dateFormat: prefDateFormat, loading: datePrefLoading } = useDateFormatPreference();
  const initialFormat = useMemo(() => getDateFormatPreference(), []);
  const initialBounds = useMemo(() => getMonthToDateBounds(initialFormat), [initialFormat]);
  const [dateFormat, setDateFormat] = useState<'ad' | 'bs'>(initialFormat);
  const editRequested = searchParams.get('edit') === '1';
  const [activeTab, setActiveTab] = useState<'attendance' | 'statement'>('attendance');

  const [employee, setEmployee] = useState<EmployeeDetail | null>(null);
  const [attendanceReport, setAttendanceReport] = useState<MonthlyAttendanceReport | null>(null);
  const [statement, setStatement] = useState<TransactionStatement | null>(null);
  const [statementLoading, setStatementLoading] = useState(false);
  const [statementError, setStatementError] = useState<string | null>(null);
  const [statementRefreshKey, setStatementRefreshKey] = useState(0);
  const [transactionFormOpen, setTransactionFormOpen] = useState(false);
  const [transactionDeleteLoading, setTransactionDeleteLoading] = useState<number | null>(null);
  const [hierarchy, setHierarchy] = useState<EnterpriseHierarchyItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [attendanceLoading, setAttendanceLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(editRequested);
  const [error, setError] = useState<string | null>(null);
  const [attendanceError, setAttendanceError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [reportStartDate, setReportStartDate] = useState(initialBounds.startDate);
  const [reportEndDate, setReportEndDate] = useState(initialBounds.endDate);
  const [rangeInitialized, setRangeInitialized] = useState(false);
  const [showWorkingOnly, setShowWorkingOnly] = useState(false);
  const [editForm, setEditForm] = useState({
    name: '',
    employee_code: '',
    branchId: '',
    departmentId: '',
    arrival_time: '',
    departure_time: '',
    is_active: true,
    is_hourly: false,
    hourly_rate: '',
  });

  const employeeDays = attendanceReport?.rows?.[0]?.days || [];
  const visibleEmployeeDays = showWorkingOnly
    ? employeeDays.filter((day) => Boolean(day?.is_working_day))
    : employeeDays;
  const totalDays = visibleEmployeeDays.length;
  const workingDays = visibleEmployeeDays.filter((day) => Boolean(day?.is_working_day)).length;
  const presentDays = visibleEmployeeDays.filter((day) => Boolean(day?.is_working_day) && Boolean(day?.present)).length;
  const absentDays = workingDays - presentDays;
  const lateDays = visibleEmployeeDays.filter((day) => Number(day?.late_seconds || 0) > 0).length;
  const earlyDays = visibleEmployeeDays.filter((day) => Number(day?.early_seconds || 0) > 0).length;
  const workedHours = visibleEmployeeDays.reduce((sum, day) => sum + Number(day?.worked_hours || 0), 0).toFixed(2);

  const enterprise = hierarchy[0] || null;
  const branchOptions = enterprise?.branches || [];
  const departmentOptions = useMemo(() => {
    if (!editForm.branchId) return enterprise?.departments || [];
    const branchId = Number(editForm.branchId);
    return (enterprise?.departments || []).filter((department) => !department.branch || department.branch.id === branchId);
  }, [editForm.branchId, enterprise]);

  useEffect(() => {
    const loadHierarchy = async () => {
      try {
        const response = await apiClient.enterprise.hierarchy();
        setHierarchy(response.enterprises || []);
      } catch {
        setHierarchy([]);
      }
    };

    loadHierarchy();
  }, []);

  useEffect(() => {
    if (!employee) return;

    setEditForm({
      name: employee.name || '',
      employee_code: employee.employee_code || '',
      branchId: employee.branch?.id ? String(employee.branch.id) : '',
      departmentId: employee.department?.id ? String(employee.department.id) : '',
      arrival_time: employee.arrival_time?.slice(0, 5) || '',
      departure_time: employee.departure_time?.slice(0, 5) || '',
      is_active: employee.is_active,
      is_hourly: Boolean(employee.is_hourly),
      hourly_rate: employee.hourly_rate != null ? String(employee.hourly_rate) : '',
    });
  }, [employee]);

  useEffect(() => {
    if (editRequested) {
      setIsEditing(true);
    }
  }, [editRequested]);

  const loadAttendance = useCallback(async (start = reportStartDate, end = reportEndDate, format = dateFormat) => {
    setAttendanceLoading(true);
    setAttendanceError(null);
    console.log("Here for format", format)
    try {
      const response = await apiClient.dashboard.getMonthlySummaryDetailed({
        startDate: start,
        endDate: end,
        employeeId: staffId,
        dateFormat: format,
      });
      setAttendanceReport(response as MonthlyAttendanceReport);
    } catch (err) {
      setAttendanceReport(null);
      setAttendanceError(err instanceof Error ? err.message : 'Failed to load attendance report');
    } finally {
      setAttendanceLoading(false);
    }
  }, [reportStartDate, reportEndDate, staffId, dateFormat]);

  useEffect(() => {
    const loadStaffDetails = async () => {
      try {
        setIsLoading(true);
        setError(null);

        // Load employee details
        const empData = await apiClient.employees.detail(staffId);
        setEmployee(empData);
      } catch (err) {
        console.error('Error loading staff details:', err);
        const errorMessage = err instanceof Error ? err.message : 'Failed to load staff details';
        setError(errorMessage);
      } finally {
        setIsLoading(false);
      }
    };

    if (staffId) {
      loadStaffDetails();
    }
  }, [staffId]);

  // Month-to-date range in the enterprise's preferred calendar (AD or BS).
  // Applied during render once the preference is known.
  if (!rangeInitialized && !datePrefLoading) {
    const bounds = getMonthToDateBounds(prefDateFormat);
    setDateFormat(prefDateFormat);
    setReportStartDate(bounds.startDate);
    setReportEndDate(bounds.endDate);
    setRangeInitialized(true);
  }

  // Initial load for attendance
  useEffect(() => {
    if (staffId && rangeInitialized) {
      loadAttendance(reportStartDate, reportEndDate, dateFormat);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staffId, rangeInitialized]);

  // Load the employee's transaction statement whenever the date filter changes
  useEffect(() => {
    if (!staffId) return;
    let cancelled = false;

    const loadStatement = async () => {
      setStatementLoading(true);
      setStatementError(null);
      try {
        const response = await apiClient.transactions.list({
          employeeId: staffId,
          startDate: reportStartDate,
          endDate: reportEndDate,
          dateFormat,
        });
        if (!cancelled) {
          setStatement(response as TransactionStatement);
        }
      } catch (err) {
        if (!cancelled) {
          setStatement(null);
          setStatementError(err instanceof Error ? err.message : 'Failed to load transaction statement');
        }
      } finally {
        if (!cancelled) {
          setStatementLoading(false);
        }
      }
    };

    loadStatement();

    return () => {
      cancelled = true;
    };
  }, [staffId, reportStartDate, reportEndDate, dateFormat, statementRefreshKey]);

  const handleExportCsv = () => {
    if (!employeeDays.length) return;

    const csv = buildCsv([
      ['Date', 'Status', 'Check In', 'Check Out', 'Break Out', 'Break In', 'Late By', 'Early By', 'Worked Hours'],
      ...employeeDays.map((day) => [
        formatDateLabel(day, dateFormat),
        day.present ? 'Present' : 'Absent',
        formatTimeLabel(day.first_check_in),
        formatTimeLabel(day.last_check_out),
        formatBreakSessionLabel(day, 'break_out'),
        formatBreakSessionLabel(day, 'break_in'),
        secondsToMinutesLabel(day.late_seconds),
        secondsToMinutesLabel(day.early_seconds),
        Number(day.worked_hours || 0).toFixed(2),
      ]),
    ]);

    downloadCsv(`staff-${staffId}-attendance-${reportStartDate}-to-${reportEndDate}.csv`, csv);
  };

  const handleExportPdf = () => {
    if (!employeeDays.length || !employee) return;
    buildStaffAttendancePdf(
      employee.name,
      employee.employee_code,
      employee.email || '',
      employee.department?.name || '',
      employee.branch?.name || '',
      employeeDays,
      `${reportStartDate} to ${reportEndDate}`,
      `staff-${employee.employee_code}-attendance-${reportStartDate}-to-${reportEndDate}.pdf`,
      dateFormat
    );
  };

  const handleExportStatementCsv = () => {
    const rows = statement?.transactions || [];
    if (!rows.length) return;

    const csv = buildCsv([
      ['Date', 'Employee', 'Code', 'Description', 'Amount', 'Running Balance'],
      ...rows.map((row) => [
        dateFormat === 'bs' ? (row.date_bs || row.date) : row.date,
        row.employee.name,
        row.employee.employee_code,
        row.desc || '',
        Number(row.amount || 0).toFixed(2),
        Number(row.running_balance || 0).toFixed(2),
      ]),
    ]);

    downloadCsv(`staff-${staffId}-statement-${reportStartDate}-to-${reportEndDate}.csv`, csv);
  };

  const handleDeleteStatementTransaction = async (transactionId: number) => {
    if (!confirm('Delete this transaction? The employee\'s due will be restored accordingly.')) return;
    setTransactionDeleteLoading(transactionId);
    try {
      const result = await apiClient.transactions.delete(transactionId);
      if (result?.due != null) {
        setEmployee((prev) => (prev ? { ...prev, due: result.due } : prev));
      }
      setStatementRefreshKey((key) => key + 1);
    } catch (err) {
      setStatementError(err instanceof Error ? err.message : 'Failed to delete transaction');
    } finally {
      setTransactionDeleteLoading(null);
    }
  };

  const handleSaveEmployee = async () => {
    setSaving(true);
    setSaveError(null);

    try {
      const updated = await apiClient.employees.update(staffId, {
        name: editForm.name,
        employee_code: editForm.employee_code,
        branch_id: editForm.branchId || null,
        department_id: editForm.departmentId || null,
        arrival_time: editForm.arrival_time,
        departure_time: editForm.departure_time,
        is_active: editForm.is_active,
        is_hourly: editForm.is_hourly,
        hourly_rate: editForm.hourly_rate,
      });

      setEmployee(updated);
      setIsEditing(false);
      router.replace(`/staff/${staffId}`);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to update employee');
    } finally {
      setSaving(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex-1 py-4 px-4 sm:px-6 lg:px-8 w-full space-y-4">
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-20" />
          <Skeleton className="h-6 w-20" />
        </div>
        <div className="grid gap-4">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-36 rounded-lg" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !employee) {
    return (
      <div className="flex-1 py-4 px-4 sm:px-6 lg:px-8 w-full space-y-4">
        <Button
          variant="ghost"
          onClick={() => router.back()}
          className="gap-2 px-0 w-fit"
        >
          <ArrowLeft className="w-4 h-4" />
          Back
        </Button>
        <Card className="border-destructive/50 bg-destructive/5 shadow-sm">
          <CardContent className="pt-4">
            <p className="text-destructive text-sm font-medium">{error || 'Staff member not found'}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const isAdmin = employee.user?.is_superuser || employee.user?.is_admin;

  return (
    <div className="flex-1 py-4 px-4 sm:px-6 lg:px-8 w-full space-y-4">
      <div className="flex items-center justify-between mb-1">
        <Button
          variant="ghost"
          onClick={() => router.back()}
          className="gap-2 px-0"
        >
          <ArrowLeft className="w-4 h-4" />
          Back
        </Button>
        <div className="flex items-center gap-2">
          {employee.is_active ? (
            <Badge variant="default" className="bg-green-600/80">Active</Badge>
          ) : (
            <Badge variant="secondary" className="bg-red-600/80 text-white">Inactive</Badge>
          )}
          {isAdmin && (
            <Badge variant="outline">Admin</Badge>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setIsEditing((value) => !value);
              router.replace(`/staff/${staffId}${isEditing ? '' : '?edit=1'}`);
            }}
          >
            {isEditing ? 'Close edit' : 'Edit profile'}
          </Button>
        </div>
      </div>

      {saveError && (
        <Card className="border-destructive/30 bg-destructive/5 shadow-sm">
          <CardContent className="pt-4">
            <p className="text-sm font-medium text-destructive">{saveError}</p>
          </CardContent>
        </Card>
      )}

      {isEditing && (
        <Card className="mb-4 border-primary/20 shadow-sm">
          <CardHeader className="border-b pb-3">
            <CardTitle className="text-xl sm:text-2xl">Edit Staff Profile</CardTitle>
            <CardDescription className="mt-1 text-sm sm:text-base">
              Update the employee name, code, branch, department, and status.
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-4 space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <label className="text-sm font-medium text-muted-foreground">Name</label>
                <Input value={editForm.name} onChange={(event) => setEditForm((current) => ({ ...current, name: event.target.value }))} />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-muted-foreground">Employee code</label>
                <Input value={editForm.employee_code} onChange={(event) => setEditForm((current) => ({ ...current, employee_code: event.target.value }))} />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-muted-foreground">Branch</label>
                <select
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={editForm.branchId}
                  onChange={(event) => setEditForm((current) => ({ ...current, branchId: event.target.value, departmentId: '' }))}
                >
                  <option value="">No branch</option>
                  {branchOptions.map((branch) => (
                    <option key={branch.id} value={branch.id}>{branch.name}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-muted-foreground">Department</label>
                <select
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={editForm.departmentId}
                  onChange={(event) => setEditForm((current) => ({ ...current, departmentId: event.target.value }))}
                >
                  <option value="">No department</option>
                  {departmentOptions.map((department) => (
                    <option key={department.id} value={department.id}>{department.name}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-muted-foreground">Arrival time</label>
                <Input
                  type="time"
                  value={editForm.arrival_time}
                  onChange={(event) => setEditForm((current) => ({ ...current, arrival_time: event.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-muted-foreground">Departure time</label>
                <Input
                  type="time"
                  value={editForm.departure_time}
                  onChange={(event) => setEditForm((current) => ({ ...current, departure_time: event.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-muted-foreground">Hourly wage</label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="e.g. 150"
                  disabled={!editForm.is_hourly}
                  value={editForm.hourly_rate}
                  onChange={(event) => setEditForm((current) => ({ ...current, hourly_rate: event.target.value }))}
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-6">
              <div className="flex items-center gap-2">
                <input
                  id="employee-active"
                  type="checkbox"
                  checked={editForm.is_active}
                  onChange={(event) => setEditForm((current) => ({ ...current, is_active: event.target.checked }))}
                  className="h-4 w-4 rounded border-input"
                />
                <label htmlFor="employee-active" className="text-sm font-medium text-foreground">
                  Active employee
                </label>
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="employee-hourly"
                  type="checkbox"
                  checked={editForm.is_hourly}
                  onChange={(event) => setEditForm((current) => ({ ...current, is_hourly: event.target.checked }))}
                  className="h-4 w-4 rounded border-input"
                />
                <label htmlFor="employee-hourly" className="text-sm font-medium text-foreground">
                  Hourly employee (posts transactions on checkout)
                </label>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={handleSaveEmployee} disabled={saving}>
                {saving ? 'Saving...' : 'Save changes'}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setIsEditing(false);
                  router.replace(`/staff/${staffId}`);
                }}
              >
                Cancel
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

        {/* Staff Information (Top) */}
        <Card className="mb-4 border-primary/20 shadow-sm">
          <CardHeader className="border-b pb-3">
            <div className="flex items-start justify-between">
              <div>
                {/* <CardTitle className="text-xl sm:text-2xl">Staff Information</CardTitle> */}
                <CardDescription className="mt-1 text-sm sm:text-base">
                  <p className='font-bold text-xl'>{employee.name}</p><span className="font-semibold text-foreground">{employee.employee_code}</span>
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <p className="text-sm font-medium text-muted-foreground">Working Hours</p>
                <p className="text-base text-foreground">
                  {(employee.arrival_time?.slice(0, 5) || '09:00')} - {(employee.departure_time?.slice(0, 5) || '18:00')}
                </p>
              </div>
              <div>
                <p className="text-sm font-medium text-muted-foreground">Pay</p>
                <p className="text-base text-foreground">
                  {employee.is_hourly
                    ? `Hourly · ${formatCurrency(employee.hourly_rate)}/hr`
                    : 'Salaried'}
                </p>
              </div>
              <div>
                <p className="text-sm font-medium text-muted-foreground">Due</p>
                <p className="text-xl font-semibold text-primary">{formatCurrency(employee.due)}</p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Shared date filter applied to both tabs */}
        <div className="mb-4">
          {rangeInitialized && (
            <AttendanceDateFilter
              mode="range"
              initialDateFormat={dateFormat}
              initialStartDate={reportStartDate}
              initialEndDate={reportEndDate}
              applyLabel="Apply"
              onApply={({ startDate, endDate, dateFormat: nextFormat }) => {
                setReportStartDate(startDate);
                setReportEndDate(endDate);
                setDateFormat(nextFormat);
                loadAttendance(startDate, endDate, nextFormat);
              }}
            />
          )}
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
          <TabsList className="mb-4 bg-transparent border-b rounded-none w-full justify-start h-auto p-0 space-x-6">
            <TabsTrigger
              value="attendance"
              className="data-active:bg-transparent data-active:border-b-2 data-active:border-primary rounded-none px-2 py-3 shadow-none"
            >
              <Calendar className="h-4 w-4" />
              Attendance
            </TabsTrigger>
            <TabsTrigger
              value="statement"
              className="data-active:bg-transparent data-active:border-b-2 data-active:border-primary rounded-none px-2 py-3 shadow-none"
            >
              <Wallet className="h-4 w-4" />
              Statement
            </TabsTrigger>
          </TabsList>

          <TabsContent value="attendance">
            <Card className="shadow-sm">
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-7">
                  <Card>
                    <CardContent className="p-3 text-center">
                      <Calendar className="mx-auto mb-2 h-5 w-5 text-blue-600" />
                      <div className="text-xs uppercase text-muted-foreground">Total Days</div>
                      <div className="text-xl font-semibold">{totalDays}</div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="p-3 text-center">
                      <CalendarCheck className="mx-auto mb-2 h-5 w-5 text-sky-600" />
                      <div className="text-xs uppercase text-muted-foreground">Working</div>
                      <div className="text-xl font-semibold">{workingDays}</div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="p-3 text-center">
                      <CheckCircle2 className="mx-auto mb-2 h-5 w-5 text-emerald-600" />
                      <div className="text-xs uppercase text-muted-foreground">Present</div>
                      <div className="text-xl font-semibold">{presentDays}</div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="p-3 text-center">
                      <XCircle className="mx-auto mb-2 h-5 w-5 text-rose-600" />
                      <div className="text-xs uppercase text-muted-foreground">Absent (WD)</div>
                      <div className="text-xl font-semibold">{absentDays}</div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="p-3 text-center">
                      <Clock className="mx-auto mb-2 h-5 w-5 text-amber-600" />
                      <div className="text-xs uppercase text-muted-foreground">Late</div>
                      <div className="text-xl font-semibold">{lateDays}</div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="p-3 text-center">
                      <AlertCircle className="mx-auto mb-2 h-5 w-5 text-orange-600" />
                      <div className="text-xs uppercase text-muted-foreground">Early</div>
                      <div className="text-xl font-semibold">{earlyDays}</div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="p-3 text-center">
                      <Clock className="mx-auto mb-2 h-5 w-5 text-violet-600" />
                      <div className="text-xs uppercase text-muted-foreground">Worked Hours</div>
                      <div className="text-xl font-semibold">{workedHours}</div>
                    </CardContent>
                  </Card>
                </div>

                <div className="flex flex-wrap items-center gap-2 print:hidden">
                  <Button
                    variant={showWorkingOnly ? 'secondary' : 'outline'}
                    className="rounded-full px-6"
                    onClick={() => setShowWorkingOnly((value) => !value)}
                  >
                    {showWorkingOnly ? 'Showing working days only' : 'Show only working days'}
                  </Button>
                  <div className="ml-auto flex gap-2">
                    <Button
                      variant="outline"
                      onClick={handleExportCsv}
                      disabled={!employeeDays.length || attendanceLoading}
                    >
                      Export CSV
                    </Button>
                    <Button
                      variant="outline"
                      onClick={handleExportPdf}
                      disabled={!employeeDays.length || attendanceLoading}
                    >
                      Export PDF
                    </Button>
                  </div>
                </div>

                {attendanceLoading ? (
                  <div className="space-y-2">
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-10 w-full" />
                  </div>
                ) : attendanceError ? (
                  <div className="text-sm text-destructive">{attendanceError}</div>
                ) : visibleEmployeeDays.length === 0 ? (
                  <div className="text-sm text-muted-foreground">No attendance data found for this range.</div>
                ) : (
                  <div className="overflow-x-auto rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Date</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Check In</TableHead>
                          <TableHead>Check Out</TableHead>
                          <TableHead>Break Out</TableHead>
                          <TableHead>Break In</TableHead>
                          <TableHead>Late By</TableHead>
                          <TableHead>Early By</TableHead>
                          <TableHead>Worked Hours</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {visibleEmployeeDays.map((day) => (
                          <TableRow
                            key={day.attendance_date}
                            className={day.is_working_day === false && !day.holiday ? 'opacity-80 bg-muted/40 select-none' : undefined}
                          >
                            <TableCell className={day.is_working_day === false && !day.holiday ? 'text-muted-foreground italic' : undefined}>
                              {formatDateLabel(day, dateFormat)}
                            </TableCell>
                            <TableCell>
                              {day.is_working_day === false ? (
                                <Badge variant="outline" className="border-dashed border-muted-foreground/50 uppercase tracking-wider text-muted-foreground">Day Off</Badge>
                              ) : (
                                <Badge variant={day.present ? 'default' : 'secondary'}>
                                  {day.present ? 'Present' : 'Absent'}
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell>{formatTimeLabel(day.first_check_in)}</TableCell>
                            <TableCell>{formatTimeLabel(day.last_check_out)}</TableCell>
                            <TableCell>{formatBreakSessionLabel(day, 'break_out')}</TableCell>
                            <TableCell>{formatBreakSessionLabel(day, 'break_in')}</TableCell>
                            <TableCell>{secondsToMinutesLabel(day.late_seconds)}</TableCell>
                            <TableCell>{secondsToMinutesLabel(day.early_seconds)}</TableCell>
                            <TableCell>{Number(day.worked_hours || 0).toFixed(2)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="statement">
            <Card className="shadow-sm">
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                  <Card className="border-primary/20">
                    <CardContent className="p-3 text-center">
                      <div className="text-xs uppercase text-muted-foreground">Due Balance</div>
                      <div className="text-xl font-semibold text-primary">{formatCurrency(statement?.employee?.due)}</div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="p-3 text-center">
                      <div className="text-xs uppercase text-muted-foreground">Opening</div>
                      <div className="text-xl font-semibold">{formatCurrency(statement?.summary?.opening_balance)}</div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="p-3 text-center">
                      <div className="text-xs uppercase text-muted-foreground">Range Total</div>
                      <div className="text-xl font-semibold">{formatCurrency(statement?.summary?.total_amount)}</div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="p-3 text-center">
                      <div className="text-xs uppercase text-muted-foreground">Transactions</div>
                      <div className="text-xl font-semibold">{statement?.summary?.transaction_count ?? 0}</div>
                    </CardContent>
                  </Card>
                </div>

                <div className="flex flex-wrap items-center gap-2 print:hidden">
                  <div className="ml-auto flex gap-2">
                    <Button
                      onClick={() => setTransactionFormOpen(true)}
                      className="gap-2"
                    >
                      <Plus className="h-4 w-4" />
                      New Transaction
                    </Button>
                    <Button
                      variant="outline"
                      onClick={handleExportStatementCsv}
                      disabled={!statement?.transactions?.length || statementLoading}
                    >
                      Export CSV
                    </Button>
                  </div>
                </div>

                {statementLoading ? (
                  <div className="space-y-2">
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-10 w-full" />
                  </div>
                ) : statementError ? (
                  <div className="text-sm text-destructive">{statementError}</div>
                ) : !statement?.transactions?.length ? (
                  <div className="text-sm text-muted-foreground">No transactions found for this range.</div>
                ) : (
                  <div className="overflow-x-auto rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Date</TableHead>
                          <TableHead>Description</TableHead>
                          <TableHead className="text-right">Amount</TableHead>
                          <TableHead className="text-right">Running Balance</TableHead>
                          <TableHead className="text-right">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {statement.transactions.map((row) => (
                          <TableRow key={row.id}>
                            <TableCell>
                              {dateFormat === 'bs' ? (row.date_bs || row.date) : row.date_ad || row.date}
                            </TableCell>
                            <TableCell>{row.desc || '—'}</TableCell>
                            <TableCell className="text-right font-medium">{formatCurrency(row.amount)}</TableCell>
                            <TableCell className="text-right">{formatCurrency(row.running_balance)}</TableCell>
                            <TableCell className="text-right">
                              <button
                                className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                                title="Delete transaction"
                                disabled={transactionDeleteLoading === row.id}
                                onClick={() => handleDeleteStatementTransaction(row.id)}
                              >
                                {transactionDeleteLoading === row.id ? (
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
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        {transactionFormOpen && (
          <TransactionFormDialog
            isOpen
            onClose={() => setTransactionFormOpen(false)}
            onSuccess={() => {
              setStatementRefreshKey((key) => key + 1);
            }}
            employees={employee ? [{ id: employee.id, name: employee.name, employee_code: employee.employee_code }] : []}
            dateFormat={dateFormat}
            defaultEmployeeId={Number(staffId)}
          />
        )}
      
    </div>
  );
}
