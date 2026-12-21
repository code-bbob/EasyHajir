'use client';

import { useParams, useRouter } from 'next/navigation';
import { useState, useEffect, useMemo, useCallback } from 'react';
import { ArrowLeft, Calendar, CalendarCheck, CalendarDays, CalendarOff, Clock, CheckCircle2, XCircle, AlertCircle, Wallet, Plus, Trash2, Loader, Pencil, Banknote, Hourglass, Download, FileDown, ArrowDownUp, ListOrdered } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { apiClient, type EnterpriseHierarchyItem } from '@/lib/api-client';
import { useAuth } from '@/lib/hooks/useAuth';
// import { getDateFormatPreference } from '@/hooks/use-date-format';
import { useDateFormatPreference, getDateFormatPreference } from '@/hooks/use-date-format';
import { getMonthToDateBounds, adToBS } from '@/lib/date-utils';
import { AttendanceDateFilter } from '@/components/AttendanceDateFilter';
import { TransactionFormDialog } from '@/components/TransactionFormDialog';
import { buildCsv, downloadCsv, attendanceStatusLabel } from '@/lib/report-export';
import { buildStaffAttendancePdf } from '@/lib/pdf-export';
import { cn, formatCurrency } from '@/lib/utils';

const BS_MONTHS = [
  'Baishakh', 'Jestha', 'Ashadh', 'Shrawan',
  'Bhadra', 'Ashwin', 'Kartik', 'Mangsir',
  'Poush', 'Magh', 'Falgun', 'Chaitra',
];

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
  arrival_time?: string;
  departure_time?: string;
  salary_type?: string;
  hourly_rate?: number | null;
  overtime_rate?: number | null;
  monthly_salary?: number | null;
  deduction_method?: 'absent_days' | 'hourly_rate';
  deduction_working_days_mode?: 'auto' | 'manual';
  deduction_working_days?: number | null;
  deduction_grace_hours?: number | null;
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
  leave?: 'full' | 'am' | 'pm' | null;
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
    salary_type?: string;
    hourly_rate?: number | null;
    monthly_salary?: number | null;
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
  const { user } = useAuth();
  const staffId = Number(params.id);
  const isAdmin = !!user?.is_admin;
  const { dateFormat: prefDateFormat, loading: datePrefLoading } = useDateFormatPreference();
  const initialFormat = useMemo(() => getDateFormatPreference(), []);
  const initialBounds = useMemo(() => getMonthToDateBounds(initialFormat), [initialFormat]);
  const [dateFormat, setDateFormat] = useState<'ad' | 'bs'>(initialFormat);
  const [activeTab, setActiveTab] = useState<'attendance' | 'statement' | 'leaves'>('attendance');

  const [employee, setEmployee] = useState<EmployeeDetail | null>(null);
  const [attendanceReport, setAttendanceReport] = useState<MonthlyAttendanceReport | null>(null);
  const [statement, setStatement] = useState<TransactionStatement | null>(null);
  const [statementLoading, setStatementLoading] = useState(false);
  const [statementError, setStatementError] = useState<string | null>(null);
  const [statementRefreshKey, setStatementRefreshKey] = useState(0);
  const [leaveBalances, setLeaveBalances] = useState<any[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<any[]>([]);
  const [leaveLoading, setLeaveLoading] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const [transactionFormOpen, setTransactionFormOpen] = useState(false);
  const [transactionDeleteLoading, setTransactionDeleteLoading] = useState<number | null>(null);
  const [hierarchy, setHierarchy] = useState<EnterpriseHierarchyItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [attendanceLoading, setAttendanceLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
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
    salary_type: 'fixed_monthly',
    hourly_rate: '',
    overtime_rate: '',
    monthly_salary: '',
    deduction_method: 'hourly_rate',
    deduction_working_days_mode: 'auto',
    deduction_working_days: '',
    deduction_grace_hours: '',
    phone: '',
  });
  const [deleting, setDeleting] = useState(false);
  const [salaryPostDialogOpen, setSalaryPostDialogOpen] = useState(false);
  const [postingMonthly, setPostingMonthly] = useState(false);
  const [postResult, setPostResult] = useState<string | null>(null);
  const [postError, setPostError] = useState<string | null>(null);
  const [postDateFormat, setPostDateFormat] = useState<'ad' | 'bs'>(initialFormat);
  const salaryNow = new Date();
  const salaryTodayBS = adToBS(salaryNow);
  const [postYear, setPostYear] = useState<number>(initialFormat === 'bs' ? salaryTodayBS.year : salaryNow.getFullYear());
  const [postMonth, setPostMonth] = useState<string>(String(initialFormat === 'bs' ? salaryTodayBS.month : salaryNow.getMonth() + 1));

  const employeeDays = attendanceReport?.rows?.[0]?.days || [];
  const visibleEmployeeDays = showWorkingOnly
    ? employeeDays.filter((day) => Boolean(day?.is_working_day))
    : employeeDays;
  const workingDays = visibleEmployeeDays.filter((day) => Boolean(day?.is_working_day)).length;
  const presentDays = visibleEmployeeDays.filter((day) => Boolean(day?.is_working_day) && Boolean(day?.present)).length;
  const leaveDays = visibleEmployeeDays.filter((day) => Boolean(day?.is_working_day) && Boolean(day?.leave) && !Boolean(day?.present)).length;
  const absentDays = workingDays - presentDays - leaveDays;
  const lateDays = visibleEmployeeDays.filter((day) => Number(day?.late_seconds || 0) > 0).length;
  const earlyDays = visibleEmployeeDays.filter((day) => Number(day?.early_seconds || 0) > 0).length;
  const workedHours = visibleEmployeeDays.reduce((sum, day) => sum + Number(day?.worked_hours || 0), 0).toFixed(2);

  const enterprise = hierarchy[0] || null;
  const branchOptions = enterprise?.branches || [];
  const departmentOptions = useMemo(
    () => enterprise?.departments || [],
    [enterprise]
  );

  useEffect(() => {
    if (!isAdmin) return;
    const loadHierarchy = async () => {
      try {
        const response = await apiClient.enterprise.hierarchy();
        setHierarchy(response.enterprises || []);
      } catch {
        setHierarchy([]);
      }
    };

    loadHierarchy();
  }, [isAdmin]);

  useEffect(() => {
    if (!employee) return;

    setEditForm({
      name: employee.name || '',
      employee_code: employee.employee_code || '',
      branchId: employee.branch?.id ? String(employee.branch.id) : '',
      departmentId: employee.department?.id ? String(employee.department.id) : '',
      arrival_time: employee.arrival_time?.slice(0, 5) || '',
      departure_time: employee.departure_time?.slice(0, 5) || '',
      salary_type: employee.salary_type || 'fixed_monthly',
      hourly_rate: employee.hourly_rate != null ? String(employee.hourly_rate) : '',
      overtime_rate: employee.overtime_rate != null ? String(employee.overtime_rate) : '',
      monthly_salary: employee.monthly_salary != null ? String(employee.monthly_salary) : '',
      deduction_method: employee.deduction_method || 'hourly_rate',
      deduction_working_days_mode: employee.deduction_working_days_mode || 'auto',
      deduction_working_days: employee.deduction_working_days != null ? String(employee.deduction_working_days) : '',
      deduction_grace_hours: employee.deduction_grace_hours != null ? String(employee.deduction_grace_hours) : '',
      phone: employee.phone || employee.phone_number || '',
    });
  }, [employee]);

  const loadAttendance = useCallback(async (start = reportStartDate, end = reportEndDate, format = dateFormat) => {
    setAttendanceLoading(true);
    setAttendanceError(null);
    try {
      let response;
      if (isAdmin) {
        response = await apiClient.dashboard.getMonthlySummaryDetailed({
          startDate: start,
          endDate: end,
          employeeId: staffId,
          dateFormat: format,
        });
      } else {
        response = await apiClient.employeeAttendance.report({
          startDate: start,
          endDate: end,
        });
      }
      setAttendanceReport(response as MonthlyAttendanceReport);
    } catch (err) {
      setAttendanceReport(null);
      setAttendanceError(err instanceof Error ? err.message : 'Failed to load attendance report');
    } finally {
      setAttendanceLoading(false);
    }
  }, [isAdmin, reportStartDate, reportEndDate, staffId, dateFormat]);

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
        let response;
        if (isAdmin) {
          response = await apiClient.transactions.list({
            employeeId: staffId,
            startDate: reportStartDate,
            endDate: reportEndDate,
            dateFormat,
          });
        } else {
          // Self-service: use payroll transactions endpoint
          const payrollRes = await apiClient.payroll.transactions({
            month: reportStartDate ? reportStartDate.substring(0, 7) : undefined,
          });
          // Adapt payroll response to statement shape
          response = {
            employee: payrollRes.employee,
            summary: {
              opening_balance: 0,
              total_amount: payrollRes.summary?.total_earned || 0,
              closing_balance: payrollRes.summary?.net || 0,
              transaction_count: payrollRes.count || 0,
              employee_count: 1,
            },
            transactions: payrollRes.transactions || [],
            count: payrollRes.count || 0,
          };
        }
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
  }, [staffId, isAdmin, reportStartDate, reportEndDate, dateFormat, statementRefreshKey]);

  // Load leave balances and requests for this employee
  useEffect(() => {
    if (!staffId) return;
    let cancelled = false;

    const loadLeaveData = async () => {
      setLeaveLoading(true);
      setLeaveError(null);
      try {
        const currentYear = new Date().getFullYear();
        let balancesRes, requestsRes;
        if (isAdmin) {
          [balancesRes, requestsRes] = await Promise.all([
            apiClient.leave.adminBalances({ employeeId: staffId, year: currentYear }),
            apiClient.leave.adminRequests({ employeeId: staffId, year: currentYear }),
          ]);
        } else {
          [balancesRes, requestsRes] = await Promise.all([
            apiClient.myLeave.balances(currentYear),
            apiClient.myLeave.requests(),
          ]);
        }
        if (!cancelled) {
          setLeaveBalances(balancesRes?.balances || []);
          setLeaveRequests(requestsRes?.requests || []);
        }
      } catch (err) {
        if (!cancelled) {
          setLeaveBalances([]);
          setLeaveRequests([]);
          setLeaveError(err instanceof Error ? err.message : 'Failed to load leave data');
        }
      } finally {
        if (!cancelled) setLeaveLoading(false);
      }
    };

    loadLeaveData();
    return () => { cancelled = true; };
  }, [staffId, isAdmin]);

  const handleExportCsv = () => {
    if (!employeeDays.length) return;

    const csv = buildCsv([
      ['Date', 'Status', 'Check In', 'Check Out', 'Break Out', 'Break In', 'Late By', 'Early By', 'Worked Hours'],
      ...employeeDays.map((day) => [
        formatDateLabel(day, dateFormat),
        attendanceStatusLabel(day),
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
    const hourlyDeduction = editForm.salary_type !== 'hourly' && editForm.deduction_method === 'hourly_rate';
    if (hourlyDeduction) {
      if (editForm.deduction_working_days_mode === 'manual') {
        const days = Number(editForm.deduction_working_days);
        if (!Number.isInteger(days) || days < 1 || days > 31) {
          setSaveError('Working days must be a whole number from 1 to 31');
          return;
        }
      }
      if (editForm.deduction_grace_hours.trim() !== '') {
        const grace = Number(editForm.deduction_grace_hours);
        if (!Number.isFinite(grace) || grace < 0 || grace > 744) {
          setSaveError('Grace hours must be a number from 0 to 744 (leave empty for one day)');
          return;
        }
      }
      if (editForm.arrival_time && editForm.departure_time && editForm.departure_time <= editForm.arrival_time) {
        setSaveError('Hourly rate deduction needs a departure time after the arrival time');
        return;
      }
    }
    setSaving(true);
    setSaveError(null);

    try {
      const updated = await apiClient.employees.update(staffId, {
        name: editForm.name,
        employee_code: editForm.employee_code,
        branch_id: editForm.branchId || '',
        department_id: editForm.departmentId || '',
        arrival_time: editForm.arrival_time,
        departure_time: editForm.departure_time,
        salary_type: editForm.salary_type,
        hourly_rate: editForm.hourly_rate,
        overtime_rate: editForm.overtime_rate,
        monthly_salary: editForm.monthly_salary,
        deduction_method: editForm.deduction_method,
        deduction_working_days_mode: editForm.deduction_working_days_mode,
        deduction_working_days: editForm.deduction_working_days_mode === 'manual' ? editForm.deduction_working_days : '',
        deduction_grace_hours: editForm.deduction_grace_hours.trim(),
        phone: editForm.phone,
      });

      setEmployee(updated);
      setIsEditing(false);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to update employee');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteEmployee = async () => {
    if (!confirm(`Delete ${employee?.name}? This will also remove their login account and cannot be undone.`)) return;
    setDeleting(true);
    setSaveError(null);

    try {
      await apiClient.employees.delete(staffId);
      router.push('/staff');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to delete employee');
      setDeleting(false);
    }
  };

  const setPostPeriodByFormat = (fmt: 'ad' | 'bs') => {
    setPostDateFormat(fmt);
    if (fmt === 'bs') {
      const today = adToBS(new Date());
      setPostYear(today.year);
      setPostMonth(String(today.month));
    } else {
      const now = new Date();
      setPostYear(now.getFullYear());
      setPostMonth(String(now.getMonth() + 1));
    }
  };

  const handlePostMonthlySalary = async () => {
    setPostingMonthly(true);
    setPostResult(null);
    setPostError(null);
    try {
      const res = await apiClient.transactions.postMonthlySalary({
        year: postYear,
        month: Number(postMonth),
        date_format: postDateFormat,
        employee_id: staffId,
      });
      const r = res?.results?.[0];
      if (!r || res?.processed_employees === 0) {
        setPostError('No eligible salary to post for this employee (hourly employees and employees without a monthly salary are skipped).');
      } else {
        const deduction = Math.abs(Number(r.deduction_amount) || 0);
        setPostResult(
          deduction > 0
            ? `Posted salary of ${formatCurrency(r.salary_amount)} for ${r.employee_name} — ${r.absent_days} absent day${r.absent_days === 1 ? '' : 's'} × ${formatCurrency(r.per_day_rate)}/day = ${formatCurrency(deduction)} deducted.`
            : `Posted salary of ${formatCurrency(r.salary_amount)} for ${r.employee_name} — full attendance (no deductions).`
        );
      }
      setStatementRefreshKey((key) => key + 1);
      const empData = await apiClient.employees.detail(staffId);
      setEmployee(empData);
    } catch (err) {
      setPostError(err instanceof Error ? err.message : 'Failed to post monthly salary');
    } finally {
      setPostingMonthly(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex-1 px-4 sm:px-6 lg:px-10 py-7 w-full space-y-6">
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-24" />
        </div>
        <div className="flex items-center gap-4">
          <Skeleton className="size-14 rounded-full" />
          <div className="space-y-2">
            <Skeleton className="h-10 w-56" />
            <Skeleton className="h-4 w-80" />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-32 rounded-[10px]" />
          ))}
        </div>
        <Skeleton className="h-96 rounded-xl" />
      </div>
    );
  }

  if (error || !employee) {
    return (
      <div className="flex-1 px-4 sm:px-6 lg:px-10 py-7 w-full space-y-6">
        <Button
          variant="ghost"
          onClick={() => router.back()}
          className="gap-2 px-0 w-fit text-muted hover:text-ink"
        >
          <ArrowLeft className="w-4 h-4" />
          Back
        </Button>
        <div className="rounded-xl border border-destructive/30 bg-absent-soft px-4 py-3 text-sm font-medium text-destructive">
          {error || 'Staff member not found'}
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 px-4 sm:px-6 lg:px-10 py-7 w-full space-y-6">
      {/* Top bar */}
      <div className="flex items-center justify-between">
        <Button
          variant="ghost"
          onClick={() => router.back()}
          className="gap-2 px-0 text-muted hover:text-ink"
        >
          <ArrowLeft className="w-4 h-4" />
          Back
        </Button>
        <div className="flex items-center gap-2">
          {employee.user?.is_superuser || employee.user?.is_admin ? (
            <span className="inline-flex items-center rounded-[5px] bg-ochre-soft px-2 py-0.5 font-mono text-[0.6875rem] font-semibold uppercase tracking-[0.02em] text-ochre">
              Admin
            </span>
          ) : null}
          {isAdmin && (
            <>
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5 rounded-[7px]"
                onClick={() => {
                  setPostResult(null);
                  setPostError(null);
                  setPostDateFormat(dateFormat);
                  setPostPeriodByFormat(dateFormat);
                  setSalaryPostDialogOpen(true);
                }}
                disabled={employee.salary_type === 'hourly'}
                title={employee.salary_type === 'hourly' ? 'Hourly employees are paid automatically on checkout' : 'Post monthly salary + absence deductions for this employee'}
              >
                <CalendarDays className="size-4" />
                Post Salary
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="rounded-[7px]"
                onClick={() => {
                  setSaveError(null);
                  setIsEditing(true);
                }}
              >
                <Pencil className="mr-1.5 h-4 w-4" />
                Edit profile
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Hero */}
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex items-center gap-4">
          <div className="flex size-14 shrink-0 items-center justify-center rounded-full bg-ochre-soft font-heading text-2xl font-semibold text-ochre">
            {employee.name.charAt(0).toUpperCase()}
          </div>
          <div>
            <h1 className="font-heading text-[2.5rem] font-semibold leading-none tracking-[-0.5px] text-ink">
              {employee.name}
            </h1>
            <p className="mt-2 font-mono text-xs uppercase tracking-[0.02em] text-[#7C7460]">
              {employee.employee_code} · {employee.branch?.name || 'No branch'} · {employee.department?.name || 'No department'}
              {employee.phone ? ` · ${employee.phone}` : ''}
              {employee.email ? ` · ${employee.email}` : ''}
            </p>
          </div>
        </div>
      </div>

      {/* Identity tickets */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Ticket
          label="Working Hours"
          value={`${(employee.arrival_time?.slice(0, 5) || '09:00')} – ${(employee.departure_time?.slice(0, 5) || '18:00')}`}
          meta={employee.salary_type === 'hourly' ? 'Hourly shift' : 'Scheduled shift'}
          foot="Daily schedule"
          icon={<Clock className="size-4" />}
          iconBg="var(--ochre-soft)"
          iconColor="var(--ochre)"
        />
        <Ticket
          label="Pay"
          value={
            employee.salary_type === 'hourly'
              ? (Number(employee.hourly_rate) > 0 ? `${formatCurrency(employee.hourly_rate)}/hr` : 'Hourly')
              : employee.salary_type === 'fixed_monthly'
                ? formatCurrency(employee.monthly_salary)
                : employee.salary_type === 'daily_by_presence'
                  ? `${formatCurrency(employee.monthly_salary)}/mo`
                  : 'Salaried'
          }
          meta={
            employee.salary_type === 'hourly'
              ? 'Hourly rate'
              : `${employee.salary_type === 'daily_by_presence' ? 'Daily by presence' : 'Fixed monthly'} · ${
                  employee.deduction_method === 'hourly_rate'
                    ? `hourly-rate deduction, ${
                        employee.deduction_working_days_mode === 'manual' && employee.deduction_working_days
                          ? `${employee.deduction_working_days} working days`
                          : 'auto working days'
                      }, ${
                        employee.deduction_grace_hours != null ? `${employee.deduction_grace_hours}h` : 'one day'
                      } grace`
                    : 'per absent day deduction'
                }`
          }
          foot="Compensation"
          icon={<Banknote className="size-4" />}
          iconBg="var(--present-soft)"
          iconColor="var(--present)"
        />
        <Ticket
          label="Due"
          value={formatCurrency(employee.due)}
          meta={Number(employee.due) > 0 ? 'Outstanding balance' : 'All settled'}
          foot={Number(employee.due) > 0 ? 'Amount owed' : 'In good standing'}
          flag={Number(employee.due) > 0}
          icon={<Wallet className="size-4" />}
          iconBg="var(--ochre-soft)"
          iconColor="var(--ochre)"
        />
      </div>



      <Dialog
        open={isEditing}
        onOpenChange={(open) => {
          setIsEditing(open);
          if (!open) setSaveError(null);
        }}
      >
        <DialogContent className="max-w-2xl overflow-y-auto max-h-[90vh]">
          <DialogHeader>
            <DialogTitle>Edit profile</DialogTitle>
            <DialogDescription>
              Update the employee name, code, branch, department, and working hours.
            </DialogDescription>
          </DialogHeader>
          {saveError && (
            <div className="mb-4 rounded-lg border border-destructive/30 bg-absent-soft px-4 py-3 text-sm font-medium text-destructive">
              {saveError}
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <label className="font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-muted">Name</label>
              <Input value={editForm.name} onChange={(event) => setEditForm((current) => ({ ...current, name: event.target.value }))} className="border-[#A89872]" />
            </div>
            <div className="space-y-2">
              <label className="font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-muted">Employee code</label>
              <Input value={editForm.employee_code} onChange={(event) => setEditForm((current) => ({ ...current, employee_code: event.target.value }))} className="border-[#A89872]" />
            </div>
            <div className="space-y-2">
              <label className="font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-muted">Phone</label>
              <Input value={editForm.phone} onChange={(event) => setEditForm((current) => ({ ...current, phone: event.target.value }))} className="border-[#A89872]" />
            </div>
            <div className="space-y-2">
              <label className="font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-muted">Branch</label>
              <select
                className="h-10 w-full rounded-lg border border-[#A89872] bg-surface px-3 text-sm text-ink focus:border-ochre focus:outline-none"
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
              <label className="font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-muted">Department</label>
              <select
                className="h-10 w-full rounded-lg border border-[#A89872] bg-surface px-3 text-sm text-ink focus:border-ochre focus:outline-none"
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
              <label className="font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-muted">Arrival time</label>
              <Input
                type="time"
                value={editForm.arrival_time}
                onChange={(event) => setEditForm((current) => ({ ...current, arrival_time: event.target.value }))}
                className="border-[#A89872]"
              />
            </div>
            <div className="space-y-2">
              <label className="font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-muted">Departure time</label>
              <Input
                type="time"
                value={editForm.departure_time}
                onChange={(event) => setEditForm((current) => ({ ...current, departure_time: event.target.value }))}
                className="border-[#A89872]"
              />
            </div>
            <div className="space-y-2 md:col-span-2">
              <label className="font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-muted">Salary type</label>
              <select
                className="h-10 w-full rounded-lg border border-[#A89872] bg-surface px-3 text-sm text-ink focus:border-ochre focus:outline-none"
                value={editForm.salary_type}
                onChange={(event) => setEditForm((current) => ({
                  ...current,
                  salary_type: event.target.value,
                  ...(event.target.value === 'hourly'
                    ? { monthly_salary: '' }
                    : { hourly_rate: '', overtime_rate: '' }),
                }))}
              >
                <option value="fixed_monthly">Fixed monthly</option>
                <option value="hourly">Hourly</option>
                <option value="daily_by_presence">Daily by presence</option>
              </select>
            </div>
            {editForm.salary_type === 'hourly' && (
              <>
                <div className="space-y-2">
                  <label className="font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-muted">Hourly rate</label>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="e.g. 150"
                    value={editForm.hourly_rate}
                    onChange={(event) => setEditForm((current) => ({ ...current, hourly_rate: event.target.value }))}
                    className="border-[#A89872]"
                  />
                </div>
                <div className="space-y-2">
                  <label className="font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-muted">Overtime rate</label>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="Defaults to hourly rate"
                    value={editForm.overtime_rate}
                    onChange={(event) => setEditForm((current) => ({ ...current, overtime_rate: event.target.value }))}
                    className="border-[#A89872]"
                  />
                </div>
              </>
            )}
            {editForm.salary_type !== 'hourly' && (
              <div className="space-y-2 md:col-span-2">
                <label className="font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-muted">Monthly salary</label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="e.g. 30000"
                  value={editForm.monthly_salary}
                  onChange={(event) => setEditForm((current) => ({ ...current, monthly_salary: event.target.value }))}
                  className="border-[#A89872]"
                />
              </div>
            )}
            {editForm.salary_type !== 'hourly' && (
              <>
                <div className="space-y-2">
                  <label className="font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-muted">Deduction</label>
                  <select
                    className="h-10 w-full rounded-lg border border-[#A89872] bg-surface px-3 text-sm text-ink focus:border-ochre focus:outline-none"
                    value={editForm.deduction_method}
                    onChange={(event) => setEditForm((current) => ({ ...current, deduction_method: event.target.value }))}
                  >
                    <option value="hourly_rate">Hourly rate deduction (default)</option>
                    <option value="absent_days">Per absent day only</option>
                  </select>
                </div>
                {editForm.deduction_method === 'hourly_rate' && (
                  <div className="space-y-2">
                    <label className="font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-muted">Working days</label>
                    <div className="flex gap-2">
                      <select
                        className="h-10 rounded-lg border border-[#A89872] bg-surface px-3 text-sm text-ink focus:border-ochre focus:outline-none"
                        value={editForm.deduction_working_days_mode}
                        onChange={(event) => setEditForm((current) => ({ ...current, deduction_working_days_mode: event.target.value }))}
                      >
                        <option value="auto">Auto calculate</option>
                        <option value="manual">Entered value</option>
                      </select>
                      {editForm.deduction_working_days_mode === 'manual' && (
                        <Input
                          type="number"
                          min="1"
                          max="31"
                          step="1"
                          placeholder="e.g. 31"
                          value={editForm.deduction_working_days}
                          onChange={(event) => setEditForm((current) => ({ ...current, deduction_working_days: event.target.value }))}
                          className="w-28 border-[#A89872]"
                        />
                      )}
                    </div>
                  </div>
                )}
                {editForm.deduction_method === 'hourly_rate' && (
                  <div className="space-y-2">
                    <label className="font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-muted">Grace hours / month</label>
                    <Input
                      type="number"
                      min="0"
                      max="744"
                      step="0.25"
                      placeholder={(() => {
                        const [ah, am] = (editForm.arrival_time || '09:00').split(':').map(Number);
                        const [dh, dm] = (editForm.departure_time || '18:00').split(':').map(Number);
                        const h = (dh * 60 + dm - (ah * 60 + am)) / 60;
                        return h > 0 ? `Default: one day (${h}h)` : 'Default: one day';
                      })()}
                      value={editForm.deduction_grace_hours}
                      onChange={(event) => setEditForm((current) => ({ ...current, deduction_grace_hours: event.target.value }))}
                      className="border-[#A89872]"
                    />
                  </div>
                )}
                {editForm.deduction_method === 'hourly_rate' && (
                  <p className="md:col-span-2 text-xs text-muted">
                    {(() => {
                      const salary = Number(editForm.monthly_salary) || 0;
                      const [ah, am] = (editForm.arrival_time || '09:00').split(':').map(Number);
                      const [dh, dm] = (editForm.departure_time || '18:00').split(':').map(Number);
                      const shiftHours = (dh * 60 + dm - (ah * 60 + am)) / 60;
                      const manualDays = editForm.deduction_working_days_mode === 'manual' ? Number(editForm.deduction_working_days) : 0;
                      const basisText = manualDays > 0 ? String(manualDays) : 'the month\'s working days';
                      const example =
                        salary > 0 && manualDays > 0 && shiftHours > 0
                          ? ` With ${formatCurrency(salary)} ÷ ${manualDays} days = ${formatCurrency(salary / manualDays)} per absent day, and ÷ ${shiftHours}h shift = ${formatCurrency(salary / manualDays / shiftHours)} per hour short.`
                          : '';
                      return `Each absent working day deducts salary ÷ ${basisText}. Time short of the ${shiftHours > 0 ? `${shiftHours}h ` : ''}arrival–departure shift (check-in to check-out; arriving late can be made up by staying late that day) is added up over the month; extra hours on other days don't offset it. If the month's total is within the grace hours (${editForm.deduction_grace_hours.trim() !== '' ? `${editForm.deduction_grace_hours}h` : `default one day${shiftHours > 0 ? `, ${shiftHours}h` : ''}`}) nothing is deducted; otherwise only the hours beyond the grace are deducted at salary ÷ ${basisText} ÷ shift hours. Grace doesn't cover absent days. Weekends, holidays and paid leave aren't deducted.${example}`;
                    })()}
                  </p>
                )}
              </>
            )}
          </div>
          <div className="mt-4 hidden">
            <input
              id="employee-hourly"
              type="checkbox"
              checked={editForm.salary_type === 'hourly'}
              onChange={() => {}}
              className="h-4 w-4 rounded border-line"
            />
            <label htmlFor="employee-hourly" className="font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-muted">
              Hourly employee (posts transactions on checkout)
            </label>
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <Button onClick={handleSaveEmployee} disabled={saving} className="rounded-full px-6">
              {saving ? 'Saving…' : 'Save changes'}
            </Button>
            <Button
              variant="outline"
              className="rounded-full px-6"
              onClick={() => setIsEditing(false)}
            >
              Cancel
            </Button>
            <div className="ml-auto">
              <Button
                variant="destructive"
                size="sm"
                className="gap-2 rounded-full px-5"
                onClick={handleDeleteEmployee}
                disabled={deleting}
              >
                {deleting ? <Loader className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                Delete employee
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={salaryPostDialogOpen}
        onOpenChange={(open) => {
          setSalaryPostDialogOpen(open);
          if (!open) {
            setPostResult(null);
            setPostError(null);
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Post Monthly Salary</DialogTitle>
            <DialogDescription>
              Calculate this month's salary and absence deductions for {employee.name}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="inline-flex h-9 items-center rounded-md border border-input bg-background p-0.5 text-sm">
              <button
                type="button"
                onClick={() => setPostPeriodByFormat('ad')}
                title="Gregorian (AD) calendar"
                className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                  postDateFormat === 'ad'
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                AD
              </button>
              <button
                type="button"
                onClick={() => setPostPeriodByFormat('bs')}
                title="Bikram Sambat (BS) calendar"
                className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                  postDateFormat === 'bs'
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                BS
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <label className="font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-muted">Year</label>
                <select
                  value={postYear}
                  onChange={(e) => setPostYear(Number(e.target.value))}
                  className="h-10 w-full rounded-lg border border-line bg-background px-3 text-sm text-ink focus:outline-none"
                >
                  {postDateFormat === 'bs'
                    ? Array.from({ length: 5 }, (_, i) => salaryTodayBS.year - 2 + i).map((y) => (
                        <option key={y} value={y}>{y} BS</option>
                      ))
                    : Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - 2 + i).map((y) => (
                        <option key={y} value={y}>{y} AD</option>
                      ))}
                </select>
              </div>
              <div className="space-y-2">
                <label className="font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-muted">Month</label>
                <select
                  value={postMonth}
                  onChange={(e) => setPostMonth(e.target.value)}
                  className="h-10 w-full rounded-lg border border-line bg-background px-3 text-sm text-ink focus:outline-none"
                >
                  {postDateFormat === 'bs'
                    ? BS_MONTHS.map((name, i) => (
                        <option key={i + 1} value={i + 1}>{name}</option>
                      ))
                    : Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                        <option key={m} value={m}>
                          {new Date(postYear, m - 1, 1).toLocaleString('default', { month: 'long' })}
                        </option>
                      ))}
                </select>
              </div>
            </div>

            {postError && (
              <div className="rounded-lg border border-destructive/30 bg-absent-soft px-4 py-3 text-sm font-medium text-destructive">
                {postError}
              </div>
            )}
            {postResult && (
              <div className="rounded-lg border border-present/30 bg-present-soft px-4 py-3 text-sm font-medium text-present">
                {postResult}
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <Button
                onClick={handlePostMonthlySalary}
                disabled={postingMonthly}
                className="flex-1 gap-2 rounded-full"
              >
                {postingMonthly ? <Loader className="h-4 w-4 animate-spin" /> : <CalendarDays className="h-4 w-4" />}
                {postingMonthly ? 'Posting…' : 'Post Salary'}
              </Button>
              <Button
                variant="outline"
                className="rounded-full px-6"
                onClick={() => setSalaryPostDialogOpen(false)}
                disabled={postingMonthly}
              >
                Cancel
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="mb-6 inline-flex w-full items-center justify-start gap-1 overflow-x-auto rounded-2xl border border-white/60 bg-white/40 p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_2px_12px_rgba(34,30,23,0.08)] backdrop-blur-xl">
          <TabsTrigger
            value="attendance"
            className="flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] px-5 py-2 text-[0.84375rem] font-medium text-muted transition-colors hover:text-ink data-active:bg-white/90 data-active:text-ink data-active:font-semibold data-active:shadow-[0_1px_4px_rgba(34,30,23,0.14)]"
          >
            <Calendar className="size-4" />
            Attendance
          </TabsTrigger>
          <TabsTrigger
            value="statement"
            className="flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] px-5 py-2 text-[0.84375rem] font-medium text-muted transition-colors hover:text-ink data-active:bg-white/90 data-active:text-ink data-active:font-semibold data-active:shadow-[0_1px_4px_rgba(34,30,23,0.14)]"
          >
            <Wallet className="size-4" />
            Statement
          </TabsTrigger>
          <TabsTrigger
            value="leaves"
            className="flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] px-5 py-2 text-[0.84375rem] font-medium text-muted transition-colors hover:text-ink data-active:bg-white/90 data-active:text-ink data-active:font-semibold data-active:shadow-[0_1px_4px_rgba(34,30,23,0.14)]"
          >
            <CalendarDays className="size-4" />
            Leaves
          </TabsTrigger>
        </TabsList>

        {/* Shared date filter applied to both tabs */}
        {rangeInitialized && (
          <AttendanceDateFilter
            mode="range"
            initialDateFormat={dateFormat}
            initialStartDate={reportStartDate}
            initialEndDate={reportEndDate}
            applyLabel="Apply"
            controlsInline
            onApply={({ startDate, endDate, dateFormat: nextFormat }) => {
              setReportStartDate(startDate);
              setReportEndDate(endDate);
              setDateFormat(nextFormat);
              loadAttendance(startDate, endDate, nextFormat);
            }}
          />
        )}

        <TabsContent value="attendance">
          <div className="bg-card border border-line rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-heading text-[1.1875rem] font-semibold leading-snug text-ink">Attendance</h2>
                <p className="mt-0.5 text-[0.78125rem] text-muted">
                  {showWorkingOnly ? 'Working days only' : 'Every day in the selected range'}
                </p>
              </div>
              <span className="whitespace-nowrap rounded-full border border-line px-2.5 py-1 font-mono text-[0.6875rem] text-muted">
                {reportStartDate} → {reportEndDate}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
              <Ticket
                compact
                label="Working"
                value={workingDays}
                meta="Weekdays"
                foot="Eligible days"
                icon={<CalendarCheck className="size-4" />}
                iconBg="var(--present-soft)"
                iconColor="var(--present)"
              />
              <Ticket
                compact
                label="Present"
                value={presentDays}
                meta="On workdays"
                foot="Checked in"
                icon={<CheckCircle2 className="size-4" />}
                iconBg="var(--present-soft)"
                iconColor="var(--present)"
              />
              <Ticket
                compact
                label="Leave"
                value={leaveDays}
                meta="Approved"
                foot="On leave"
                icon={<CalendarOff className="size-4" />}
                iconBg="blue-50"
                iconColor="rgb(59 130 246)"
              />
              <Ticket
                compact
                flag={absentDays > 0}
                label="Absent"
                value={absentDays}
                meta="Workdays missed"
                foot="No check-in"
                icon={<XCircle className="size-4" />}
                iconBg="var(--absent-soft)"
                iconColor="var(--absent)"
              />
              <Ticket
                compact
                label="Late"
                value={lateDays}
                meta="Arrivals"
                foot="Past cutoff"
                icon={<Clock className="size-4" />}
                iconBg="var(--ochre-soft)"
                iconColor="var(--ochre)"
              />
              <Ticket
                compact
                label="Early"
                value={earlyDays}
                meta="Departures"
                foot="Left early"
                icon={<AlertCircle className="size-4" />}
                iconBg="var(--ochre-soft)"
                iconColor="var(--ochre)"
              />
              <Ticket
                compact
                label="Hours"
                value={workedHours}
                valueSuffix="h"
                meta="Total worked"
                foot="Billed hours"
                icon={<Hourglass className="size-4" />}
                iconBg="var(--ochre-soft)"
                iconColor="var(--ochre)"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 print:hidden">
              <Button
                variant={showWorkingOnly ? 'secondary' : 'outline'}
                size="sm"
                className="rounded-full px-5"
                onClick={() => setShowWorkingOnly((value) => !value)}
              >
                {showWorkingOnly ? 'Showing working days only' : 'Show only working days'}
              </Button>
              <div className="ml-auto flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-2 rounded-full"
                  onClick={handleExportCsv}
                  disabled={!employeeDays.length || attendanceLoading}
                >
                  <FileDown className="h-4 w-4" />
                  Export CSV
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-2 rounded-full"
                  onClick={handleExportPdf}
                  disabled={!employeeDays.length || attendanceLoading}
                >
                  <Download className="h-4 w-4" />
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
              <div className="py-10 text-center text-[0.84375rem] text-muted">No attendance data found for this range.</div>
            ) : (
              <LedgerTable
                head={['Date', 'Status', 'Check In', 'Check Out', 'Break Out', 'Break In', 'Late By', 'Early By', 'Worked Hours']}
                rows={visibleEmployeeDays.map((day) => ({
                  key: day.attendance_date,
                  cells: [
                    <span
                      key="date"
                      className={cn(!day.is_working_day && !day.holiday && 'italic text-muted-foreground')}
                    >
                      {formatDateLabel(day, dateFormat)}
                    </span>,
                    !day.is_working_day ? (
                      <StatusPill key="status" tone="off">Day off</StatusPill>
                    ) : day.leave ? (
                      <StatusPill key="status" tone="leave">
                        {day.leave === 'full' ? 'On Leave' : `Leave (${day.leave === 'am' ? 'First half' : 'Second half'})`}
                      </StatusPill>
                    ) : (
                      <StatusPill key="status" tone={day.present ? 'present' : 'absent'}>
                        {day.present ? 'Present' : 'Absent'}
                      </StatusPill>
                    ),
                    <span key="ci" className="font-mono text-[0.8125rem]">{formatTimeLabel(day.first_check_in)}</span>,
                    <span key="co" className="font-mono text-[0.8125rem]">{formatTimeLabel(day.last_check_out)}</span>,
                    <span key="bo" className="font-mono text-[0.8125rem]">{formatBreakSessionLabel(day, 'break_out')}</span>,
                    <span key="bi" className="font-mono text-[0.8125rem]">{formatBreakSessionLabel(day, 'break_in')}</span>,
                    <span key="late" className="font-mono text-[0.8125rem]">{secondsToMinutesLabel(day.late_seconds)}</span>,
                    <span key="early" className="font-mono text-[0.8125rem]">{secondsToMinutesLabel(day.early_seconds)}</span>,
                    <span key="hours" className="font-mono text-[0.8125rem]">{Number(day.worked_hours || 0).toFixed(2)}h</span>,
                  ],
                }))}
              />
            )}
          </div>
        </TabsContent>

        <TabsContent value="statement">
          <div className="bg-card border border-line rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-heading text-[1.1875rem] font-semibold leading-snug text-ink">Statement</h2>
                <p className="mt-0.5 text-[0.78125rem] text-muted">
                  Transactions for the selected range
                </p>
              </div>
              <span className="whitespace-nowrap rounded-full border border-line px-2.5 py-1 font-mono text-[0.6875rem] text-muted">
                {reportStartDate} → {reportEndDate}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Ticket
                compact
                flag={Number(statement?.employee?.due) > 0}
                label="Due Balance"
                value={formatCurrency(statement?.employee?.due)}
                meta="Outstanding"
                foot="Amount owed"
                icon={<Wallet className="size-4" />}
                iconBg="var(--ochre-soft)"
                iconColor="var(--ochre)"
              />
              <Ticket
                compact
                label="Opening"
                value={formatCurrency(statement?.summary?.opening_balance)}
                meta="Range start"
                foot="Opening balance"
                icon={<Banknote className="size-4" />}
                iconBg="var(--present-soft)"
                iconColor="var(--present)"
              />
              <Ticket
                compact
                label="Range Total"
                value={formatCurrency(statement?.summary?.total_amount)}
                meta="Net change"
                foot="During range"
                icon={<ArrowDownUp className="size-4" />}
                iconBg="var(--ochre-soft)"
                iconColor="var(--ochre)"
              />
              <Ticket
                compact
                label="Transactions"
                value={statement?.summary?.transaction_count ?? 0}
                meta="Entries"
                foot="In range"
                icon={<ListOrdered className="size-4" />}
                iconBg="var(--ochre-soft)"
                iconColor="var(--ochre)"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 print:hidden">
              <div className="ml-auto flex gap-2">
                <Button
                  onClick={() => setTransactionFormOpen(true)}
                  size="sm"
                  className="gap-2 rounded-full"
                >
                  <Plus className="h-4 w-4" />
                  New Transaction
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-2 rounded-full"
                  onClick={handleExportStatementCsv}
                  disabled={!statement?.transactions?.length || statementLoading}
                >
                  <FileDown className="h-4 w-4" />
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
              <div className="py-10 text-center text-[0.84375rem] text-muted">No transactions found for this range.</div>
            ) : (
              <LedgerTable
                head={['Date', 'Description', 'Amount', 'Running Balance', 'Actions']}
                right={[2, 3, 4]}
                rows={statement.transactions.map((row) => ({
                  key: row.id,
                  cells: [
                    <span key="date" className="font-mono text-[0.8125rem]">
                      {dateFormat === 'bs' ? (row.date_bs || row.date) : row.date_ad || row.date}
                    </span>,
                    <span key="desc">{row.desc || '—'}</span>,
                    <span key="amount" className="font-medium">{formatCurrency(row.amount)}</span>,
                    <span key="balance" className="font-mono text-[0.8125rem]">{formatCurrency(row.running_balance)}</span>,
                    <button
                      key="del"
                      className="ml-auto flex items-center rounded-lg p-1.5 text-muted transition-colors hover:bg-absent-soft hover:text-absent"
                      title="Delete transaction"
                      disabled={transactionDeleteLoading === row.id}
                      onClick={() => handleDeleteStatementTransaction(row.id)}
                    >
                      {transactionDeleteLoading === row.id ? (
                        <Loader className="h-4 w-4 animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4" />
                      )}
                    </button>,
                  ],
                }))}
              />
            )}
          </div>
        </TabsContent>

        <TabsContent value="leaves">
          <div className="bg-card border border-line rounded-xl p-6 space-y-6">
            <div>
              <h2 className="font-heading text-[1.1875rem] font-semibold leading-snug text-ink">Leaves</h2>
              <p className="mt-0.5 text-[0.78125rem] text-muted">Balances and request history for {new Date().getFullYear()}</p>
            </div>

            {leaveLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : leaveError ? (
              <div className="text-sm text-destructive">{leaveError}</div>
            ) : (
              <>
                {/* Balances */}
                <div>
                  <h3 className="mb-3 font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-muted">Balances</h3>
                  {leaveBalances.length === 0 ? (
                    <p className="text-sm text-muted">No leave balances found for this year.</p>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {leaveBalances.map((b) => (
                        <div key={b.id} className="rounded-lg border border-line p-4">
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-sm">{b.leave_type?.name || 'Unknown'}</span>
                            <span className="font-mono text-[0.6875rem] text-muted">{b.year}</span>
                          </div>
                          <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                            <div>
                              <p className="font-mono text-lg font-semibold text-ink">{b.allocated_days}</p>
                              <p className="text-[0.625rem] text-muted uppercase">Allocated</p>
                            </div>
                            <div>
                              <p className="font-mono text-lg font-semibold text-ochre">{b.used_days}</p>
                              <p className="text-[0.625rem] text-muted uppercase">Used</p>
                            </div>
                            <div>
                              <p className="font-mono text-lg font-semibold text-present">{b.available_days}</p>
                              <p className="text-[0.625rem] text-muted uppercase">Available</p>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Requests */}
                <div>
                  <h3 className="mb-3 font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-muted">Requests</h3>
                  {leaveRequests.length === 0 ? (
                    <p className="text-sm text-muted">No leave requests found for this year.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="mt-1 w-full border-separate border-spacing-0">
                        <thead>
                          <tr>
                            {['Type', 'Duration', 'From', 'To', 'Days', 'Status'].map((h) => (
                              <th key={h} className="border-b border-line px-1.5 pb-2 pt-1 text-left font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-[#9AA1AE]">
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {leaveRequests.map((req) => (
                            <tr key={req.id} className="even:bg-[#F6F2E9]">
                              <td className="px-1.5 py-3 text-[0.84375rem] font-medium">{req.leave_type?.name || '—'}</td>
                              <td className="px-1.5 py-3 text-[0.84375rem]">
                                {req.leave_duration === 'full' ? 'Full day' : req.leave_duration === 'am' ? 'First half' : 'Second half'}
                              </td>
                              <td className="px-1.5 py-3 font-mono text-[0.8125rem]">{req.start_date_bs || req.start_date}</td>
                              <td className="px-1.5 py-3 font-mono text-[0.8125rem]">{req.end_date_bs || req.end_date}</td>
                              <td className="px-1.5 py-3 font-mono text-[0.8125rem] text-right">{req.days}</td>
                              <td className="px-1.5 py-3">
                                <StatusPill tone={req.status === 'approved' ? 'present' : req.status === 'rejected' ? 'absent' : 'off'}>
                                  {req.status}
                                </StatusPill>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </TabsContent>
      </Tabs>

      {isAdmin && transactionFormOpen && (
        <TransactionFormDialog
          isOpen
          onClose={() => setTransactionFormOpen(false)}
          onSuccess={(result) => {
            setStatementRefreshKey((key) => key + 1);
            const newDue = result?.employee?.due;
            if (typeof newDue === 'number') {
              setEmployee((prev) => (prev ? { ...prev, due: newDue } : prev));
            }
          }}
          employees={employee ? [{ id: employee.id, name: employee.name, employee_code: employee.employee_code }] : []}
          dateFormat={dateFormat}
          defaultEmployeeId={Number(staffId)}
        />
      )}
    </div>
  );
}

function StatusPill({ tone, children }: { tone: 'present' | 'absent' | 'off' | 'leave'; children: React.ReactNode }) {
  const styles: Record<typeof tone, string> = {
    present: 'bg-present-soft text-present',
    absent: 'bg-absent-soft text-absent',
    off: 'border border-dashed border-muted-foreground/50 text-muted-foreground',
    leave: 'bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-400',
  };
  return (
    <span
      className={cn(
        'inline-block rounded-[5px] px-2 py-0.5 font-mono text-[0.6875rem] font-semibold uppercase tracking-[0.02em]',
        styles[tone]
      )}
    >
      {children}
    </span>
  );
}

function LedgerTable({ head, right = [], rows }: { head: string[]; right?: number[]; rows: { key: string | number; cells: React.ReactNode[] }[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="mt-1 w-full border-separate border-spacing-0">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th
                key={h}
                className={cn(
                  'border-b border-line px-1.5 pb-2 pt-1 text-left font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-[#9AA1AE]',
                  right.includes(i) && 'text-right'
                )}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="even:bg-[#F6F2E9]">
              {row.cells.map((cell, i) => (
                <td key={i} className={cn('px-1.5 py-3 text-[0.84375rem]', right.includes(i) && 'text-right')}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Ticket({
  label,
  value,
  valueSuffix,
  meta,
  foot,
  icon,
  iconBg,
  iconColor,
  flag = false,
  compact = false,
}: {
  label: string;
  value: string | number;
  valueSuffix?: string;
  meta?: string;
  foot?: string;
  icon: React.ReactNode;
  iconBg: string;
  iconColor: string;
  flag?: boolean;
  compact?: boolean;
}) {
  return (
    <div className="min-w-0">
      <div
        className={cn(
          'relative rounded-t-[10px] border border-line border-b-0 bg-card px-3 pb-3 pt-4 sm:px-5 sm:pb-4 sm:pt-5',
          flag && 'border-[#D9BFB2] bg-absent-soft',
          compact && 'px-3 pb-3 pt-4'
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <span className={cn('text-[0.6875rem] font-medium text-muted sm:text-[0.8125rem]', flag && 'text-[#6E3123]', compact && 'text-[0.6875rem]')}>
            {label}
          </span>
          <span
            className="flex size-[26px] shrink-0 items-center justify-center rounded-full sm:size-[30px]"
            style={{ background: iconBg, color: iconColor }}
          >
            {icon}
          </span>
        </div>
        <div
          className={cn(
            'mt-2 font-mono font-semibold leading-none tracking-[-0.5px] truncate sm:mt-3',
            compact ? 'text-[1.1875rem]' : 'text-[1.25rem] sm:text-[1.75rem]'
          )}
        >
          {value}
          {valueSuffix && <span className={cn('font-semibold', compact ? 'text-[0.78125rem]' : 'text-[0.78125rem] sm:text-[0.9375rem]')}>{valueSuffix}</span>}
        </div>
        {meta && <div className={cn('mt-1 text-[0.6875rem] text-muted sm:mt-1.5 sm:text-xs', flag && 'text-[#6E3123]')}>{meta}</div>}
      </div>
      <div className={cn('ticket-perf', flag && 'ticket-perf-flag')} />
      <div
        className={cn(
          'rounded-b-[10px] border border-line border-t-0 bg-card px-3 py-2 font-mono text-[0.625rem] tracking-[0.03em] text-muted sm:px-5 sm:py-2.5 sm:text-[0.65625rem]',
          flag && 'border-[#D9BFB2] bg-absent-soft text-[#6E3123]',
          compact && 'px-3 py-2'
        )}
      >
        {foot}
      </div>
    </div>
  );
}
