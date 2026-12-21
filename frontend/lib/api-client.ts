// lib/api-client.ts
const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

interface TokenStorage {
  access: string | null;
  refresh: string | null;
}

let tokenStorage: TokenStorage = {
  access: null,
  refresh: null,
};

let isRefreshing = false;
let refreshSubscribers: Array<(token: string) => void> = [];

function normalizeToken(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

// Load tokens from localStorage on initialization
if (typeof window !== 'undefined') {
  try {
    const stored = localStorage.getItem('tokens');
    if (stored) {
      const parsed = JSON.parse(stored) as Partial<TokenStorage>;
      tokenStorage = {
        access: normalizeToken(parsed.access),
        refresh: normalizeToken(parsed.refresh),
      };
    }
  } catch (e) {
    console.error('Failed to load tokens from localStorage');
  }
}

export function setTokens(access: string, refresh: string) {
  tokenStorage = {
    access: normalizeToken(access),
    refresh: normalizeToken(refresh),
  };
  if (typeof window !== 'undefined') {
    localStorage.setItem('tokens', JSON.stringify(tokenStorage));
  }
}

export function clearTokens() {
  tokenStorage = { access: null, refresh: null };
  if (typeof window !== 'undefined') {
    localStorage.removeItem('tokens');
  }
}

export function getAccessToken() {
  return normalizeToken(tokenStorage.access);
}

function getRefreshToken() {
  return normalizeToken(tokenStorage.refresh);
}

function onRefreshed(token: string) {
  refreshSubscribers.forEach((callback) => callback(token));
  refreshSubscribers = [];
}

function addRefreshSubscriber(callback: (token: string) => void) {
  refreshSubscribers.push(callback);
}

async function refreshAccessToken(): Promise<string | null> {
  const refreshToken = getRefreshToken();
  if (!refreshToken) {
    clearTokens();
    return null;
  }

  try {
    const response = await fetch(`${API_BASE}/userauth/api/refresh-token/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: refreshToken }),
    });

    if (response.ok) {
      const data = await response.json();
      if (data.access) {
        setTokens(data.access, data.refresh || refreshToken);
        return data.access;
      }
    } else {
      clearTokens();
    }
  } catch (err) {
    clearTokens();
  }

  return null;
}

export type PayrollPreviewRow = {
  employee_id: number;
  employee_name: string;
  employee_code: string;
  branch: string | null;
  department: string | null;
  salary_type: 'fixed_monthly' | 'daily_by_presence' | 'hourly' | string;
  due: number;
  status: 'ready' | 'posted' | 'missing_salary' | 'auto';
  working_days: number;
  present_days: number;
  net: number;
  // salaried
  monthly_salary?: number;
  paid_leave_days?: number;
  absent_days?: number;
  upcoming_days?: number;
  per_day_rate?: number;
  deduction?: number;
  deduction_method?: 'absent_days' | 'hourly_rate';
  absence_deduction?: number;
  // salaried, hourly-rate deduction only
  paid_half_leave_days?: number;
  working_days_basis?: number;
  working_days_basis_mode?: 'auto' | 'manual';
  shift_minutes?: number;
  per_hour_rate?: number;
  short_minutes?: number;
  short_days?: Array<{ date: string; short_minutes: number }>;
  grace_minutes?: number;
  grace_mode?: 'default' | 'custom';
  charged_short_minutes?: number;
  shortfall_deduction?: number;
  incomplete_days?: string[];
  capped?: boolean;
  // hourly
  hourly_rate?: number | null;
  overtime_rate?: number | null;
  earned?: number;
};

export type PayrollPreview = {
  year: number;
  month: number;
  date_format: 'ad' | 'bs';
  label: string;
  period_start: string;
  period_end: string;
  totals: {
    gross: number;
    deductions: number;
    net: number;
    hourly_earned: number;
    posted: number;
    ready: number;
    missing_salary: number;
    employees: number;
  };
  rows: PayrollPreviewRow[];
};

export interface ApiResponse<T> {
  data?: T;
  error?: string;
  detail?: string;
}

export interface AttendanceRow {
  employee: {
    id: number;
    employee_code: string;
    name: string;
  };
  present: boolean;
  leave?: 'full' | 'am' | 'pm' | null;
  check_in?: string | null;
  check_out?: string | null;
  break_sessions?: Array<{
    break_out?: string | null;
    break_in?: string | null;
  }>;
  break_out?: string | null;
  break_in?: string | null;
  ot_in?: string | null;
  ot_out?: string | null;
  worked_minutes: number;
  summary?: {
    id: number;
    employee: number;
    attendance_date: string;
    first_check_in?: string | null;
    last_check_out?: string | null;
    worked_minutes: number;
    worked_hours: number;
    present: boolean;
    last_event_type?: number | null;
    last_event_time?: string | null;
  };
}

export interface DashboardData {
  attendance_rows: AttendanceRow[];
  attendance_date: string;
  day_info?: {
    is_working_day: boolean;
    holiday?: string | null;
  };
  stats: {
    total_employees: number;
    present_today: number;
    absent_today: number;
    average_worked_minutes: number;
    average_worked_hours: number;
    highest_working_time: {
      employee: {
        id: number;
        employee_code: string;
        name: string;
      } | null;
      worked_minutes: number;
      worked_hours: number;
    } | null;
    lowest_working_time: {
      employee: {
        id: number;
        employee_code: string;
        name: string;
      } | null;
      worked_minutes: number;
      worked_hours: number;
    } | null;
  };
}

export interface DashboardStats {
  total_employees: number;
  present_today: number;
  absent_today: number;
  average_worked_minutes: number;
  average_worked_hours: number;
  highest_working_time: {
    employee: { id: number; employee_code: string; name: string } | null;
    worked_minutes: number;
    worked_hours: number;
  } | null;
  lowest_working_time: {
    employee: { id: number; employee_code: string; name: string } | null;
    worked_minutes: number;
    worked_hours: number;
  } | null;
}

export interface DepartmentSummary {
  id: number;
  name: string;
  stats: DashboardStats;
  attendance_rows?: AttendanceRow[];
}

export interface BranchSummary {
  id: number;
  name: string;
  stats: DashboardStats;
  departments?: DepartmentSummary[];
}

export interface EnterpriseSummary {
  id: number;
  name: string;
  branches: BranchSummary[];
  departments: DepartmentSummary[];
}


export interface HierarchicalDashboardData {
  enterprise: EnterpriseSummary;
  attendance_date: string;
}

export interface BranchDashboardData {
  branch: BranchSummary & { attendance_rows?: AttendanceRow[] };
  enterprise?: {
    id: number;
    name: string;
    branches: Array<{ id: number; name: string }>;
  };
  attendance_date: string;
}

export interface DepartmentDashboardData {
  department: DepartmentSummary;
  enterprise?: {
    id: number;
    name: string;
    branches: Array<{ id: number; name: string }>;
  };
  attendance_date: string;
}

export interface EnterpriseBranchDepartment {
  id: number;
  name: string;
  address?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  created_at?: string;
}

export interface ManualPunchResponse {
  message: string;
  date: string;
  created_count: number;
  /** Id shared by every punch this request created; pass to undoManualPunches. */
  batch: string | null;
  event_ids: number[];
  skipped_count: number;
  results: Array<{
    employee_id: number;
    name: string;
    created: Array<{ event: 'check_in' | 'check_out'; time: string }>;
    skipped: Array<{ event: 'check_in' | 'check_out'; reason: string }>;
  }>;
}

export interface ManualPunchItem {
  id: number;
  employee: { id: number; name: string; employee_code: string; department: string | null };
  event_type: number;
  event_label: string;
  event_time: string;
  date_ad: string;
  date_bs: string | null;
  note: string;
  bulk: boolean;
  batch: string | null;
  posted_by: string | null;
}

export interface ManualPunchListResponse {
  start_date: string;
  end_date: string;
  count: number;
  truncated: boolean;
  results: ManualPunchItem[];
}

/** Day status codes: P present, A absent, W weekend, H holiday, L leave, HL half leave, '' future. */
export type RegisterStatus = 'P' | 'A' | 'W' | 'H' | 'L' | 'HL' | '';

export interface RegisterDay {
  date_ad: string;
  date_bs: string | null;
  status: RegisterStatus;
  remark: string;
  is_working_day: boolean;
  holiday: string | null;
  leave: 'full' | 'am' | 'pm' | null;
  planned_in: string | null;
  planned_out: string | null;
  planned_minutes: number;
  check_in: string | null;
  check_out: string | null;
  break_out: string | null;
  break_in: string | null;
  worked_minutes: number;
  ot_minutes: number;
  late_in_minutes: number;
  late_out_minutes: number;
  early_in_minutes: number;
  early_out_minutes: number;
}

export interface RegisterEmployee {
  employee: { id: number; name: string; employee_code: string; department: string | null; branch: string | null };
  days: RegisterDay[];
  totals: {
    present: number;
    absent: number;
    weekend: number;
    holiday: number;
    leave: number;
    planned_minutes: number;
    worked_minutes: number;
    ot_minutes: number;
    late_count: number;
    late_in_minutes: number;
    early_out_minutes: number;
  };
}

export interface AttendanceRegister {
  enterprise: { id: number; name: string };
  start_date: string;
  end_date: string;
  start_date_bs: string | null;
  end_date_bs: string | null;
  generated_at: string;
  days: Array<{ date_ad: string; date_bs: string | null; weekday: string }>;
  employees: RegisterEmployee[];
}

export interface AttendanceRowWithLateness extends AttendanceRow {
  late_seconds?: number;
  late_duration?: string | null;
  early_seconds?: number;
  early_duration?: string | null;
  scheduled_arrival?: string;
  scheduled_departure?: string;
}

export interface LateArrivalItem {
  employee: AttendanceRow['employee'];
  check_in: string;
  scheduled_arrival: string;
  late_seconds: number;
  late_minutes: number;
  summary?: AttendanceRow['summary'];
}

export interface EarlyDepartureItem {
  employee: AttendanceRow['employee'];
  check_out: string;
  scheduled_departure: string;
  early_seconds: number;
  early_minutes: number;
  summary?: AttendanceRow['summary'];
}

export interface LateArrivalsData {
  late_arrivals: LateArrivalItem[];
  count: number;
  attendance_date: string;
  pagination?: {
    next?: string | null;
    previous?: string | null;
    page?: number;
    page_size?: number;
  };
}

export interface EarlyDeparturesData {
  early_departures: EarlyDepartureItem[];
  count: number;
  attendance_date: string;
  pagination?: {
    next?: string | null;
    previous?: string | null;
    page?: number;
    page_size?: number;
  };
}

export interface TopContributor {
  employee: {
    id: number;
    employee_code: string;
    name: string;
  } | null;
  worked_minutes: number;
  worked_hours: number;
}

export interface TopContributorsData {
  top_contributors: TopContributor[];
  attendance_date: string;
  limit: number;
}

export interface EnterpriseHierarchyItem {
  id: number;
  name: string;
  address?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  licensed?: boolean;
  licensed_until?: string | null;
  max_alowed_employees?: number;
  date_format_preference?: 'ad' | 'bs';
  branches: EnterpriseBranchDepartment[];
  departments: Array<{
    id: number;
    name: string;
    arrival_time?: string | null;
    departure_time?: string | null;
    created_at?: string;
  }>;
}

/**
 * Fired on window after staff or departments are created, edited or deleted,
 * so long-lived UI (the sidebar) can reload without a page refresh.
 */
export const ORG_DATA_CHANGED_EVENT = 'easyhajir:org-data-changed';

/** Pass a successful result through and tell listeners the org data changed. */
const notifyOrgChanged = <T,>(result: T): T => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(ORG_DATA_CHANGED_EVENT));
  }
  return result;
};

class ApiClient {
  private baseUrl = API_BASE;

  async request<T>(
    endpoint: string,
    options: RequestInit & { skipAuth?: boolean } = {}
  ): Promise<T> {
    const url = `${this.baseUrl}${endpoint}`;
    const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;

    const headers: Record<string, string> = {
      ...((options.headers as Record<string, string>) || {}),
    };

    if (!isFormData && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    // Add JWT token if available
    const token = options.skipAuth ? null : getAccessToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const defaultOptions: RequestInit = {
      credentials: 'include',
      ...options,
      headers,
    };

    let response = await fetch(url, defaultOptions);

    // If we get 401 and have a refresh token, try to refresh and retry
    if (response.status === 401 && !options.skipAuth && getRefreshToken()) {
      // Only attempt refresh if not already refreshing to avoid multiple concurrent refresh calls
      if (!isRefreshing) {
        isRefreshing = true;
        const newAccessToken = await refreshAccessToken();
        isRefreshing = false;

        if (newAccessToken) {
          // Retry the request with the new token
          headers['Authorization'] = `Bearer ${newAccessToken}`;
          const retryOptions: RequestInit = {
            ...defaultOptions,
            headers,
          };
          response = await fetch(url, retryOptions);
        }
      } else {
        // If already refreshing, wait for the refresh to complete
        return new Promise((resolve, reject) => {
          addRefreshSubscriber((token: string) => {
            headers['Authorization'] = `Bearer ${token}`;
            const retryOptions: RequestInit = {
              ...defaultOptions,
              headers,
            };
            fetch(url, retryOptions)
              .then((res) => res.json().then((data) => resolve(data)))
              .catch(reject);
          });
        });
      }
    }

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      if (response.status === 401 || errorData?.code === 'token_not_valid' || /token not valid/i.test(errorData?.detail || '')) {
        clearTokens();
      }
      throw new Error(
        errorData.detail ||
        errorData.error ||
        `API Error: ${response.status}`
      );
    }

    return response.json();
  }

  // Dashboard endpoints
  dashboard = {
    getAttendance: (branchId?: number | null, departmentId?: number | null, dateFormat?: 'ad' | 'bs', attendanceDate?: string) => {
      const params = new URLSearchParams();
      if (branchId) params.append('branch_id', branchId.toString());
      if (departmentId) params.append('department_id', departmentId.toString());
      if (dateFormat) params.append('date_format', dateFormat);
      if (attendanceDate) params.append('attendance_date', attendanceDate);
      const queryString = params.toString();
      console.debug('[api-client] getAttendance', { branchId, departmentId, dateFormat, queryString });
      return this.request<DashboardData>(`/attendance/api/daily/${queryString ? `?${queryString}` : ''}`);
    },
    getLateArrivals: (branchId?: number | null, departmentId?: number | null, attendanceDate?: string | null, dateFormat?: 'ad' | 'bs') => {
      const params = new URLSearchParams();
      if (branchId) params.append('branch_id', branchId.toString());
      if (departmentId) params.append('department_id', departmentId.toString());
      if (attendanceDate) params.append('attendance_date', attendanceDate);
      if (dateFormat) params.append('date_format', dateFormat);
      const queryString = params.toString();
      console.debug('[api-client] getLateArrivals', { branchId, departmentId, attendanceDate, dateFormat, queryString });
      return this.request<LateArrivalsData>(`/attendance/api/dashboard/late-arrivals/${queryString ? `?${queryString}` : ''}`);
    },
    getEarlyDepartures: (branchId?: number | null, departmentId?: number | null, attendanceDate?: string | null, dateFormat?: 'ad' | 'bs') => {
      const params = new URLSearchParams();
      if (branchId) params.append('branch_id', branchId.toString());
      if (departmentId) params.append('department_id', departmentId.toString());
      if (attendanceDate) params.append('attendance_date', attendanceDate);
      if (dateFormat) params.append('date_format', dateFormat);
      const queryString = params.toString();
      console.debug('[api-client] getEarlyDepartures', { branchId, departmentId, attendanceDate, dateFormat, queryString });
      return this.request<EarlyDeparturesData>(`/attendance/api/dashboard/early-departures/${queryString ? `?${queryString}` : ''}`);
    },
    getTopContributors: (branchId?: number | null, departmentId?: number | null, dateFormat?: 'ad' | 'bs', limit?: number, attendanceDate?: string | null) => {
      const params = new URLSearchParams();
      if (branchId) params.append('branch_id', branchId.toString());
      if (departmentId) params.append('department_id', departmentId.toString());
      if (dateFormat) params.append('date_format', dateFormat);
      if (limit) params.append('limit', String(limit));
      if (attendanceDate) params.append('attendance_date', attendanceDate);
      const queryString = params.toString();
      return this.request<TopContributorsData>(`/attendance/api/dashboard/top-contributors/${queryString ? `?${queryString}` : ''}`);
    },
    // Monthly attendance summary endpoints (server supports month or arbitrary date ranges)
    getMonthlySummary: (options: {
      year?: number;
      month?: number;
      startDate?: string;
      endDate?: string;
      branchId?: number | null;
      departmentId?: number | null;
      employeeId?: number | null;
      dateFormat?: 'ad' | 'bs';
    }) => {
      const params = new URLSearchParams();
      if (options.startDate) params.append('start_date', options.startDate);
      if (options.endDate) params.append('end_date', options.endDate);
      if (options.year) params.append('year', String(options.year));
      if (options.month) params.append('month', String(options.month));
      if (options.branchId) params.append('branch_id', options.branchId.toString());
      if (options.departmentId) params.append('department_id', options.departmentId.toString());
      if (options.employeeId) params.append('employee_id', options.employeeId.toString());
      if (options.dateFormat) params.append('date_format', options.dateFormat);
      const queryString = params.toString();
      console.debug('[api-client] getMonthlySummary', { ...options, queryString });
      return this.request<any>(`/attendance/api/reports/monthly-summary/${queryString ? `?${queryString}` : ''}`);
    },
    getMonthlySummaryDetailed: (options: {
      year?: number;
      month?: number;
      startDate?: string;
      endDate?: string;
      branchId?: number | null;
      departmentId?: number | null;
      employeeId?: number | null;
      dateFormat?: 'ad' | 'bs';
    }) => {
      const params = new URLSearchParams();
      if (options.startDate) params.append('start_date', options.startDate);
      if (options.endDate) params.append('end_date', options.endDate);
      if (options.year) params.append('year', String(options.year));
      if (options.month) params.append('month', String(options.month));
      if (options.branchId) params.append('branch_id', options.branchId.toString());
      if (options.departmentId) params.append('department_id', options.departmentId.toString());
      if (options.employeeId) params.append('employee_id', options.employeeId.toString());
      if (options.dateFormat) params.append('date_format', options.dateFormat);
      const queryString = params.toString();
      console.debug('[api-client] getMonthlySummaryDetailed', { ...options, queryString });
      return this.request<any>(`/attendance/api/reports/monthly-summary-detailed/${queryString ? `?${queryString}` : ''}`);
    },
    getEmployeeDashboard: () =>
      this.request<any>('/attendance/api/employee-dashboard/'),
    getHierarchical: () =>
      this.request<HierarchicalDashboardData>('/attendance/api/dashboard/hierarchical/'),
    getBranch: (branchId: number) =>
      this.request<BranchDashboardData>(`/attendance/api/dashboard/branch/${branchId}/`),
    getDepartment: (departmentId: number) =>
      this.request<DepartmentDashboardData>(`/attendance/api/dashboard/department/${departmentId}/`),
  };

  // Manual attendance event posting (admin)
  attendance = {
    postManualEvent: (data: { employee_id: number; event_type: number | string; event_time?: string }) =>
      this.request<any>('/attendance/api/attendance/manual-event/', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    // Bulk manual punch: mark check-in/out for many employees on one day
    // (e.g. when the biometric device is down).
    manualPunch: (data: {
      employee_ids: number[];
      date: string; // AD YYYY-MM-DD
      check_in?: string | null; // HH:MM
      check_out?: string | null; // HH:MM
      use_schedule?: boolean;
      include_check_in?: boolean;
      include_check_out?: boolean;
      skip_existing?: boolean;
      note?: string;
    }) =>
      this.request<ManualPunchResponse>('/attendance/api/attendance/manual-punch/', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    listManualPunches: (options: { startDate?: string; endDate?: string; employeeId?: number | null } = {}) => {
      const params = new URLSearchParams();
      if (options.startDate) params.append('start_date', options.startDate);
      if (options.endDate) params.append('end_date', options.endDate);
      if (options.employeeId) params.append('employee_id', String(options.employeeId));
      const qs = params.toString();
      return this.request<ManualPunchListResponse>(`/attendance/api/attendance/manual-punches/${qs ? `?${qs}` : ''}`);
    },
    /** Undo manual punches by id (e.g. the ones just entered) or a whole bulk batch. */
    undoManualPunches: (data: { event_ids?: number[]; batch?: string }) =>
      this.request<{ message: string; deleted_count: number }>('/attendance/api/attendance/manual-punches/undo/', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    deleteManualPunch: (eventId: number) =>
      this.request<{ message: string }>(`/attendance/api/attendance/manual-punches/${eventId}/`, {
        method: 'DELETE',
      }),
    getRegister: (options: {
      startDate: string; // AD YYYY-MM-DD
      endDate: string; // AD YYYY-MM-DD
      branchId?: number | null;
      departmentId?: number | null;
      employeeId?: number | null;
    }) => {
      const params = new URLSearchParams({ start_date: options.startDate, end_date: options.endDate });
      if (options.branchId) params.append('branch_id', String(options.branchId));
      if (options.departmentId) params.append('department_id', String(options.departmentId));
      if (options.employeeId) params.append('employee_id', String(options.employeeId));
      return this.request<AttendanceRegister>(`/attendance/api/reports/attendance-register/?${params.toString()}`);
    },
  };

  // Employee transaction / statement endpoints
  transactions = {
    list: (options: {
      employeeId?: number | null;
      branchId?: number | null;
      departmentId?: number | null;
      startDate?: string | null;
      endDate?: string | null;
      dateFormat?: 'ad' | 'bs';
      page?: number;
    } = {}) => {
      const params = new URLSearchParams();
      if (options.employeeId) params.append('employee_id', options.employeeId.toString());
      if (options.branchId) params.append('branch_id', options.branchId.toString());
      if (options.departmentId) params.append('department_id', options.departmentId.toString());
      if (options.startDate) params.append('start_date', options.startDate);
      if (options.endDate) params.append('end_date', options.endDate);
      if (options.dateFormat) params.append('date_format', options.dateFormat);
      if (options.page) params.append('page', options.page.toString());
      const queryString = params.toString();
      return this.request<any>(`/transaction/api/transactions/${queryString ? `?${queryString}` : ''}`);
    },
    create: (data: {
      employee_id: number;
      amount: number;
      date: string;
      date_format?: 'ad' | 'bs';
      desc?: string;
    }) =>
      this.request<any>('/transaction/api/transactions/', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    delete: (id: number) =>
      this.request<any>(`/transaction/api/transactions/${id}/`, {
        method: 'DELETE',
      }),
    previewMonthlySalary: (options: {
      year: number;
      month: number;
      dateFormat?: 'ad' | 'bs';
      branchId?: number | null;
      departmentId?: number | null;
    }) => {
      const params = new URLSearchParams({ year: String(options.year), month: String(options.month) });
      if (options.dateFormat) params.append('date_format', options.dateFormat);
      if (options.branchId) params.append('branch_id', String(options.branchId));
      if (options.departmentId) params.append('department_id', String(options.departmentId));
      return this.request<PayrollPreview>(`/transaction/api/salary/preview/?${params.toString()}`);
    },
    /**
     * Post a month's salaries. employee_id = one person (re-posts if already
     * posted); branch_id / department_id narrow a bulk run; only_unposted skips
     * anyone already posted so their entries are left exactly as they are.
     */
    postMonthlySalary: (data: {
      year: number;
      month: number;
      date_format?: string;
      employee_id?: number;
      branch_id?: string | number | null;
      department_id?: string | number | null;
      only_unposted?: boolean;
    }) =>
      this.request<any>('/transaction/api/salary/post-monthly/', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    /** Undo a monthly run: removes that month's salary + deduction entries and restores dues. */
    unpostMonthlySalary: (data: {
      year: number;
      month: number;
      date_format?: string;
      employee_id?: number;
      branch_id?: string | number | null;
      department_id?: string | number | null;
    }) =>
      this.request<{ label: string; unposted_employees: number; removed_transactions: number; reversed_amount: number }>(
        '/transaction/api/salary/unpost-monthly/',
        { method: 'POST', body: JSON.stringify(data) },
      ),
  };

  // Device endpoints
  device = {
    heartbeat: () =>
      this.request('/attendance/iclock/getrequest/'),

    sendData: (data: Record<string, any>) =>
      this.request('/attendance/iclock/cdata/', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
  };

  // Auth endpoints
  auth = {
    login: (email: string, password: string) =>
      this.request<any>('/userauth/api/login/', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({ email, password }),
      }),

    logout: () =>
      this.request('/userauth/api/logout/', { method: 'POST' }),

    getCurrentUser: () =>
      this.request<any>('/userauth/api/info/'),
  };

  // User management endpoints
  users = {
    create: (userData: { username: string; password: string; email?: string; first_name?: string; last_name?: string }) =>
      this.request<any>('/userauth/api/users/create/', {
        method: 'POST',
        body: JSON.stringify(userData),
      }),
  };

  // Enterprise endpoints
  enterprise = {
    hierarchy: () =>
      this.request<{ enterprises: EnterpriseHierarchyItem[] }>('/enterprise/api/hierarchy/'),

    updatePreference: (enterpriseId: number, data: { date_format_preference: 'ad' | 'bs' }) =>
      this.request<any>(`/enterprise/api/enterprise/${enterpriseId}/update-preference/`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),

    createDepartment: (data: { name: string; enterprise_id?: number; arrival_time?: string | null; departure_time?: string | null }) =>
      this.request<any>('/enterprise/api/departments/', {
        method: 'POST',
        body: JSON.stringify(data),
      }).then(notifyOrgChanged),
    updateDepartment: (departmentId: number, data: Record<string, any>) =>
      this.request<any>(`/enterprise/api/departments/${departmentId}/`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }).then(notifyOrgChanged),
    deleteDepartment: (departmentId: number) =>
      this.request<any>(`/enterprise/api/departments/${departmentId}/`, {
        method: 'DELETE',
      }).then(notifyOrgChanged),

    holidays: {
      list: () =>
        this.request<any>('/enterprise/api/holidays/'),
      create: (data: { name: string; date: string; holiday_type?: string; repeats_yearly?: boolean }) =>
        this.request<any>('/enterprise/api/holidays/', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      update: (holidayId: number, data: Record<string, any>) =>
        this.request<any>(`/enterprise/api/holidays/${holidayId}/`, {
          method: 'PUT',
          body: JSON.stringify(data),
        }),
      delete: (holidayId: number) =>
        this.request<any>(`/enterprise/api/holidays/${holidayId}/`, {
          method: 'DELETE',
        }),
    },

    workingDays: {
      get: () =>
        this.request<any>('/enterprise/api/working-days/'),
      update: (data: { working_days: number[]; department_id?: number | null; branch_id?: number | null }) =>
        this.request<any>('/enterprise/api/working-days/', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
    },
  };

  // Employee management endpoints
  employees = {
    list: () =>
      this.request<any>('/enterprise/api/employees/'),

    listWithFilters: (branchId?: number | null, departmentId?: number | null) => {
      const params = new URLSearchParams();
      if (branchId) params.append('branch_id', branchId.toString());
      if (departmentId) params.append('department_id', departmentId.toString());
      const queryString = params.toString();
      return this.request<any>(`/enterprise/api/employees/${queryString ? `?${queryString}` : ''}`);
    },

    listAllWithFilters: async (branchId?: number | null, departmentId?: number | null) => {
      const params = new URLSearchParams();
      if (branchId) params.append('branch_id', branchId.toString());
      if (departmentId) params.append('department_id', departmentId.toString());

      const baseQuery = params.toString();
      let page = 1;
      let totalCount = 0;
      const results: any[] = [];

      while (true) {
        const pageParams = new URLSearchParams(baseQuery);
        pageParams.append('page', String(page));
        const queryString = pageParams.toString();
        const response = await this.request<any>(`/enterprise/api/employees/${queryString ? `?${queryString}` : ''}`);

        if (page === 1 && typeof response?.count === 'number') {
          totalCount = response.count;
        }

        const pageResults = Array.isArray(response?.results) ? response.results : [];
        results.push(...pageResults);

        if (pageResults.length === 0 || !response?.next) {
          break;
        }

        page += 1;
      }

      return { count: totalCount || results.length, results };
    },

    create: (data: FormData) =>
      this.request<any>('/enterprise/api/employees/create/', {
        method: 'POST',
        body: data,
      }).then(notifyOrgChanged),

    detail: (employeeId: number) =>
      this.request<any>(`/enterprise/api/employees/${employeeId}/`),

    update: (employeeId: number, data: Record<string, any>) =>
      this.request<any>(`/enterprise/api/employees/${employeeId}/`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }).then(notifyOrgChanged),

    delete: (employeeId: number) =>
      this.request<any>(`/enterprise/api/employees/${employeeId}/`, {
        method: 'DELETE',
      }).then(notifyOrgChanged),

    linkUser: (employeeId: number, userId: number) =>
      this.request<any>('/enterprise/api/employees/link-user/', {
        method: 'POST',
        body: JSON.stringify({ employee_id: employeeId, user_id: userId }),
      }),

    connectDevice: (employeeId: number, deviceIdentifier: string) =>
      this.request<any>('/enterprise/api/employees/connect-device/', {
        method: 'POST',
        body: JSON.stringify({ employee_id: employeeId, device_identifier: deviceIdentifier }),
      }),

    syncToDevice: (employeeId: number, deviceSerialNumber: string) =>
      this.request<any>('/enterprise/api/employees/sync-device/', {
        method: 'POST',
        body: JSON.stringify({ employee_id: employeeId, device_serial_number: deviceSerialNumber }),
      }),
  };

  // Biometric device endpoints
  biometric = {
    enrollEmployee: (employeeId: number, deviceId: number, deviceUserId: string) =>
      this.request<any>('/enterprise/api/biometric/enroll/', {
        method: 'POST',
        body: JSON.stringify({ employee_id: employeeId, device_id: deviceId, device_user_id: deviceUserId }),
      }),

    listEnrollments: () =>
      this.request<any>('/enterprise/api/biometric/enroll/'),

    listDevices: () =>
      this.request<any>('/enterprise/api/biometric/devices/'),
  };

  // Leave management endpoints
  leave = {
    types: () =>
      this.request<{ leave_types: any[] }>('/leave/api/leave/types/'),

    createType: (data: { name: string; code?: string; description?: string; default_days?: number; is_paid?: boolean; max_consecutive_days?: number | null; active?: boolean }) =>
      this.request<any>('/leave/api/leave/types/create/', {
        method: 'POST',
        body: JSON.stringify(data),
      }),

    updateType: (id: number, data: Record<string, any>) =>
      this.request<any>(`/leave/api/leave/types/${id}/`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),

    deleteType: (id: number) =>
      this.request<any>(`/leave/api/leave/types/${id}/`, {
        method: 'DELETE',
      }),

    adminRequests: (options: { year?: number; status?: string; employeeId?: number; leaveTypeId?: number } = {}) => {
      const params = new URLSearchParams();
      if (options.year) params.append('year', String(options.year));
      if (options.status) params.append('status', options.status);
      if (options.employeeId) params.append('employee_id', String(options.employeeId));
      if (options.leaveTypeId) params.append('leave_type_id', String(options.leaveTypeId));
      const queryString = params.toString();
      return this.request<{ requests: any[] }>(`/leave/api/leave/requests/admin/${queryString ? `?${queryString}` : ''}`);
    },

    submit: (data: { employee_id: number; leave_type_id: number; start_date: string; end_date?: string; leave_duration?: 'full' | 'am' | 'pm'; reason?: string }) =>
      this.request<any>('/leave/api/leave/requests/', {
        method: 'POST',
        body: JSON.stringify(data),
      }),

    action: (requestId: number, data: { action: 'approve' | 'reject' | 'cancel'; reason?: string }) =>
      this.request<any>(`/leave/api/leave/requests/${requestId}/action/`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),

    adminBalances: (options: { year?: number; employeeId?: number; leaveTypeId?: number } = {}) => {
      const params = new URLSearchParams();
      if (options.year) params.append('year', String(options.year));
      if (options.employeeId) params.append('employee_id', String(options.employeeId));
      if (options.leaveTypeId) params.append('leave_type_id', String(options.leaveTypeId));
      const queryString = params.toString();
      return this.request<{ balances: any[] }>(`/leave/api/leave/balances/admin/${queryString ? `?${queryString}` : ''}`);
    },

    adjustBalance: (data: { employee_id: number; leave_type_id: number; year: number; allocated_days: number }) =>
      this.request<any>('/leave/api/leave/balances/adjust/', {
        method: 'POST',
        body: JSON.stringify(data),
      }),

    bulkAdjustBalance: (data: { employee_ids: number[]; leave_type_id: number; year: number; allocated_days: number }) =>
      this.request<any>('/leave/api/leave/balances/bulk-adjust/', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
  };

  // Employee self-service profile
  employeeProfile = {
    get: () => this.request<any>('/employee/api/profile/'),
  };

  // Employee self-service payroll endpoints
  payroll = {
    summary: (year?: number) => {
      const params = new URLSearchParams();
      if (year) params.append('year', String(year));
      const qs = params.toString();
      return this.request<any>(`/employee/api/payroll/summary/${qs ? `?${qs}` : ''}`);
    },

    transactions: (options: { month?: string; page?: number } = {}) => {
      const params = new URLSearchParams();
      if (options.month) params.append('month', options.month);
      if (options.page) params.append('page', String(options.page));
      const qs = params.toString();
      return this.request<any>(`/employee/api/payroll/transactions/${qs ? `?${qs}` : ''}`);
    },

    currentDue: () =>
      this.request<any>('/employee/api/payroll/current-due/'),
  };

  // Employee self-service leave endpoints
  myLeave = {
    balances: (year?: number) => {
      const params = new URLSearchParams();
      if (year) params.append('year', String(year));
      const qs = params.toString();
      return this.request<any>(`/employee/api/leave/balances/${qs ? `?${qs}` : ''}`);
    },

    requests: (options: { status?: string; page?: number } = {}) => {
      const params = new URLSearchParams();
      if (options.status) params.append('status', options.status);
      if (options.page) params.append('page', String(options.page));
      const qs = params.toString();
      return this.request<any>(`/employee/api/leave/requests/${qs ? `?${qs}` : ''}`);
    },

    submitRequest: (data: {
      leave_type_id: number;
      start_date: string;
      end_date?: string;
      leave_duration?: string;
      reason?: string;
    }) =>
      this.request<any>('/employee/api/leave/requests/', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
  };

  // Employee self-service attendance endpoints
  employeeAttendance = {
    monthly: (month?: string) => {
      const params = new URLSearchParams();
      if (month) params.append('month', month);
      const qs = params.toString();
      return this.request<any>(`/employee/api/attendance/monthly/${qs ? `?${qs}` : ''}`);
    },

    report: (options: { startDate?: string; endDate?: string } = {}) => {
      const params = new URLSearchParams();
      if (options.startDate) params.append('start_date', options.startDate);
      if (options.endDate) params.append('end_date', options.endDate);
      const qs = params.toString();
      return this.request<any>(`/employee/api/attendance/report/${qs ? `?${qs}` : ''}`);
    },
  };
}

export const apiClient = new ApiClient();
