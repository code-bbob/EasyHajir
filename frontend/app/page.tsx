'use client';

import { useEffect, useState, useMemo, useCallback } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { apiClient, type DashboardData, type LateArrivalItem, type EarlyDepartureItem, type LateArrivalsData, type EarlyDeparturesData, type TopContributorsData } from '@/lib/api-client';
import { useAuth } from '@/lib/hooks/useAuth';
import { AddEmployeeModal } from '@/components/AddEmployeeModal';
import { AddDepartmentModal } from '@/components/AddDepartmentModal';
import { useFilters } from '@/hooks/useFilters';
import { useDateFormatPreference } from '@/hooks/use-date-format';
import { cn } from '@/lib/utils';

// shadcn UI Components
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

// Recharts for Data Visualization
import { Bar, BarChart, ResponsiveContainer, XAxis, YAxis, Tooltip as ChartTooltip, Cell } from 'recharts';
import { Users, UserCheck, UserX, Clock, Plus, Trophy, Medal, Award } from 'lucide-react';

export default function HomePage() {
  const { user, loading: authLoading, isAuthenticated } = useAuth();
  const router = useRouter();
  const { dateFormat } = useDateFormatPreference();
  const [showAddEmployeeModal, setShowAddEmployeeModal] = useState(false);
  const [showAddDepartmentModal, setShowAddDepartmentModal] = useState(false);

  // Hierarchical dashboard state
  const {
    selectedBranchId: hierarchicalSelectedBranchId,
    selectedDepartmentId: hierarchicalSelectedDepartmentId,
    setBranch,
    setDepartment,
  } = useFilters();

  const [lateArrivals, setLateArrivals] = useState<LateArrivalItem[]>([]);
  const [earlyDepartures, setEarlyDepartures] = useState<EarlyDepartureItem[]>([]);
  const [lateEarlyLoading, setLateEarlyLoading] = useState(false);
  const [exceptionsTab, setExceptionsTab] = useState<'recent' | 'late' | 'early'>('recent');

  const [dashboardData, setDashboardData] = useState<DashboardData | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(true);
  const [dashboardError, setDashboardError] = useState<string | null>(null);

  const fetchDashboardAttendance = useCallback(async () => {
    const params = new URLSearchParams();
    if (hierarchicalSelectedBranchId) params.append('branch_id', String(hierarchicalSelectedBranchId));
    if (hierarchicalSelectedDepartmentId) params.append('department_id', String(hierarchicalSelectedDepartmentId));
    if (dateFormat) params.append('date_format', dateFormat);

    // The dashboard endpoint is paginated (50/page). Fetch the first page and
    // surface it immediately so the page (and the Top Contributions chart)
    // renders fast, then merge the remaining pages in the background.
    const requestPage = (page: number) => {
      const queryParams = new URLSearchParams(params);
      if (page > 1) queryParams.append('page', String(page));
      const queryString = queryParams.toString();
      return apiClient.request<
        DashboardData & { pagination?: { next?: string | null } }
      >(`/attendance/api/daily/${queryString ? `?${queryString}` : ''}`);
    };

    const first = await requestPage(1);
    setDashboardData(first);
    setDashboardLoading(false);

    const mergeRows = (prev: DashboardData | null, incoming: DashboardData): DashboardData => {
      if (!prev) return incoming;
      const existing = new Map(
        (prev.attendance_rows ?? []).map((row) => [row.employee?.id, row])
      );
      for (const row of incoming.attendance_rows ?? []) {
        if (row.employee && !existing.has(row.employee.id)) {
          existing.set(row.employee.id, row);
        }
      }
      return {
        ...incoming,
        attendance_rows: Array.from(existing.values()),
      };
    };

    let page = 2;
    while (first.pagination?.next && page <= 200) {
      let response: DashboardData & { pagination?: { next?: string | null } };
      try {
        response = await requestPage(page);
      } catch (err) {
        // Keep showing the rows we already have instead of dropping them.
        break;
      }
      setDashboardData((prev) => mergeRows(prev, response));
      if (!response.pagination?.next) break;
      page += 1;
    }
  }, [hierarchicalSelectedBranchId, hierarchicalSelectedDepartmentId, dateFormat]);

  const refetch = useCallback(async () => {
    setDashboardData(null);
    setDashboardLoading(true);
    setDashboardError(null);
    try {
      await fetchDashboardAttendance();
    } catch (err) {
      setDashboardError(err instanceof Error ? err.message : 'Failed to load data');
      setDashboardLoading(false);
    }
  }, [fetchDashboardAttendance]);

  // Initial load.
  useEffect(() => {
    if (authLoading || !isAuthenticated) return;
    // refetch() only updates state after the first page arrives; the rule
    // cannot statically prove the async boundary, so suppress it here.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refetch();
  }, [authLoading, isAuthenticated, refetch]);

  const [localData, setLocalData] = useState<DashboardData | null>(null);

  // keep localData in sync with server responses
  useEffect(() => {
    if (dashboardData) setLocalData(dashboardData);
  }, [dashboardData]);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      router.push('/login');
    }
  }, [authLoading, isAuthenticated, router]);

  // Subscribe to backend SSE events and apply lightweight deltas to localData
  useEffect(() => {
    if (!isAuthenticated) return;
    const base = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
    const url = `${base}/attendance/api/events/stream/`;
    let es: EventSource | null = null;

    const applyEventToData = (prev: DashboardData | null, payload: any): DashboardData | null => {
      if (!prev || !payload) return prev;
      try {
        const next = JSON.parse(JSON.stringify(prev)) as DashboardData;
        const empId = Number(payload.employee_id);
        const eventType = Number(payload.event_type);
        const eventTime = payload.event_time;
        const authoritativeFirstCheckIn = payload.first_check_in ?? null;
        const authoritativeLastCheckOut = payload.last_check_out ?? null;
        const authoritativeWorkedMinutes = typeof payload.worked_minutes !== 'undefined' ? Number(payload.worked_minutes) : null;

        let found = false;
        next.attendance_rows = next.attendance_rows || [];
        for (let i = 0; i < next.attendance_rows.length; i++) {
          const row = next.attendance_rows[i];
            if (row.employee && row.employee.id === empId) {
            found = true;
            row.present = true;
            // Prefer authoritative summary values from the payload when available.
            if (authoritativeFirstCheckIn) {
              row.check_in = authoritativeFirstCheckIn;
            } else if (eventType === 0) {
              row.check_in = eventTime;
            }

            if (authoritativeLastCheckOut) {
              row.check_out = authoritativeLastCheckOut;
            } else if (eventType === 1) {
              row.check_out = eventTime;
            }

            // If the backend provided worked_minutes for a completed checkout,
            // use it. Otherwise, on a checkout event try a best-effort compute.
            // While the employee is still clocked in, keep the live
            // "worked so far" value instead of the stored one (0 until checkout).
            if (authoritativeWorkedMinutes !== null && authoritativeLastCheckOut) {
              row.worked_minutes = authoritativeWorkedMinutes;
              if (!row.summary) row.summary = {} as any;
              const sref = row.summary as any;
              sref.worked_minutes = authoritativeWorkedMinutes;
              sref.worked_hours = +(authoritativeWorkedMinutes / 60).toFixed(2);
            } else if (eventType === 1) {
              try {
                const checkIn = row.check_in ? new Date(row.check_in) : null;
                const checkOut = row.check_out ? new Date(row.check_out) : null;
                if (checkIn && checkOut && !isNaN(checkIn.getTime()) && !isNaN(checkOut.getTime())) {
                  const mins = Math.max(0, Math.floor((checkOut.getTime() - checkIn.getTime()) / 60000));
                  row.worked_minutes = mins;
                  if (!row.summary) row.summary = {} as any;
                  const sref = row.summary as any;
                  sref.worked_minutes = mins;
                  sref.worked_hours = +(mins / 60).toFixed(2);
                }
              } catch (e) {
                // ignore calculation errors
              }
            }

            if (eventType === 2) row.break_out = eventTime;
            if (eventType === 3) row.break_in = eventTime;
            if (eventType === 4) row.ot_in = eventTime;
            if (eventType === 5) row.ot_out = eventTime;
            if (!row.summary) row.summary = {} as any;
            const summaryRef = row.summary as any;
            summaryRef.last_event_type = eventType;
            summaryRef.last_event_time = eventTime;
            // Keep summary fields in-sync if backend provided them
            if (authoritativeFirstCheckIn) summaryRef.first_check_in = authoritativeFirstCheckIn;
            if (authoritativeLastCheckOut) summaryRef.last_check_out = authoritativeLastCheckOut;
            break;
          }
        }

        if (!found) {
          next.attendance_rows.unshift({
            employee: { id: empId, employee_code: String(empId), name: payload.employee_name, user: { id: 0, username: '', email: '', first_name: '', last_name: '' } },
            present: true,
            check_in: eventType === 0 ? eventTime : null,
            check_out: eventType === 1 ? eventTime : null,
            break_out: eventType === 2 ? eventTime : null,
            break_in: eventType === 3 ? eventTime : null,
            ot_in: eventType === 4 ? eventTime : null,
            ot_out: eventType === 5 ? eventTime : null,
            worked_minutes: 0,
            summary: { id: 0, employee: empId, employee_name: payload.employee_name, employee_code: String(empId), attendance_date: next.attendance_date, worked_minutes: 0, worked_hours: 0, present: true } as any,
          } as any);
        }

        // update simple stats heuristically
        try {
          next.stats = next.stats || ({} as any);
          next.stats.present_today = next.attendance_rows.filter(r => r.present).length;
          next.stats.absent_today = Math.max((next.stats.total_employees || next.attendance_rows.length) - next.stats.present_today, 0);
        } catch (e) {
          // ignore
        }

        return next;
      } catch (e) {
        return prev;
      }
    };

    try {
      es = new EventSource(url);
      es.onmessage = (e) => {
        try {
          const payload = JSON.parse(e.data);
          setLocalData((prev) => applyEventToData(prev ?? dashboardData ?? null, payload));
        } catch (err) {
          // fallback to refetch if we cannot parse or apply delta
          refetch();
        }
      };
      es.onerror = () => {
        // connection error - continue polling via API
      };
    } catch (err) {
      // SSE initialization failed - continue polling via API
    }

    return () => {
      if (es) es.close();
    };
  }, [isAuthenticated, refetch, dashboardData]);

  // Periodically refresh live "worked so far" for employees still clocked in so
  // the attendance tables grow throughout the day, not only after checkout.
  // (The Top Contributions chart refreshes on its own lighter-weight timer.)
  useEffect(() => {
    if (!isAuthenticated) return;

    const tick = () => {
      setLocalData((prev) => {
        if (!prev || !prev.attendance_rows?.length) return prev;
        const now = Date.now();
        const next = JSON.parse(JSON.stringify(prev)) as DashboardData;
        for (const row of next.attendance_rows) {
          if (!row.present || !row.check_in || row.check_out) continue;
          const checkInMs = new Date(row.check_in).getTime();
          if (isNaN(checkInMs)) continue;
          let breakMs = 0;
          for (const session of row.break_sessions ?? []) {
            const outMs = session.break_out ? new Date(session.break_out).getTime() : NaN;
            const inMs = session.break_in ? new Date(session.break_in).getTime() : NaN;
            if (!isNaN(outMs) && !isNaN(inMs)) breakMs += Math.max(0, inMs - outMs);
            else if (!isNaN(outMs)) breakMs += Math.max(0, now - outMs);
          }
          const workedMinutes = Math.max(0, Math.floor((now - checkInMs) / 60000) - Math.floor(breakMs / 60000));
          row.worked_minutes = workedMinutes;
          if (!row.summary) row.summary = {} as any;
          const sref = row.summary as any;
          sref.worked_minutes = workedMinutes;
          sref.worked_hours = +(workedMinutes / 60).toFixed(2);
        }
        return next;
      });
    };

    const interval = setInterval(tick, 30000);
    return () => clearInterval(interval);
  }, [isAuthenticated]);

  // Top Contributions chart data. Fetched independently (single lightweight
  // request) so the chart renders fast without waiting for the paginated
  // dashboard fetch, and refreshed periodically so it grows through the day.
  const [topContributorsData, setTopContributorsData] = useState<TopContributorsData | null>(null);
  const [topContributorsLoading, setTopContributorsLoading] = useState(true);

  const loadTopContributors = useCallback(async () => {
    try {
      const result = await apiClient.dashboard.getTopContributors(
        hierarchicalSelectedBranchId,
        hierarchicalSelectedDepartmentId,
        dateFormat,
        10
      );
      setTopContributorsData(result);
    } catch (err) {
      // keep previous chart data on transient failures
    } finally {
      setTopContributorsLoading(false);
    }
  }, [hierarchicalSelectedBranchId, hierarchicalSelectedDepartmentId, dateFormat]);

  useEffect(() => {
    if (!isAuthenticated) return;
    // loadTopContributors() only updates state after the fetch resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadTopContributors();
    const interval = setInterval(loadTopContributors, 60000);
    return () => clearInterval(interval);
  }, [isAuthenticated, loadTopContributors]);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;

    const fetchAllPages = async <T extends { pagination?: { next?: string | null } }>(
      path: string,
      params: URLSearchParams
    ): Promise<T[]> => {
      const results: T[] = [];
      let page = 1;
      while (true) {
        const queryParams = new URLSearchParams(params);
        if (page > 1) queryParams.append('page', String(page));
        const queryString = queryParams.toString();
        const response = await apiClient.request<T>(
          `${path}${queryString ? `?${queryString}` : ''}`
        );
        results.push(response);
        if (!response.pagination?.next || page >= 200) break;
        page += 1;
      }
      return results;
    };

    const loadLateEarly = async () => {
      try {
        setLateEarlyLoading(true);
        const baseParams = new URLSearchParams();
        if (hierarchicalSelectedBranchId) baseParams.append('branch_id', String(hierarchicalSelectedBranchId));
        if (hierarchicalSelectedDepartmentId) baseParams.append('department_id', String(hierarchicalSelectedDepartmentId));
        if (dateFormat) baseParams.append('date_format', dateFormat);

        const [latePages, earlyPages] = await Promise.all([
          fetchAllPages<LateArrivalsData>('/attendance/api/dashboard/late-arrivals/', baseParams),
          fetchAllPages<EarlyDeparturesData>('/attendance/api/dashboard/early-departures/', baseParams),
        ]);

        if (cancelled) return;
        setLateArrivals(latePages.flatMap((p) => p.late_arrivals ?? []));
        setEarlyDepartures(earlyPages.flatMap((p) => p.early_departures ?? []));
      } catch (err) {
        if (!cancelled) {
          setLateArrivals([]);
          setEarlyDepartures([]);
        }
      } finally {
        if (!cancelled) setLateEarlyLoading(false);
      }
    };

    loadLateEarly();

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, dateFormat, hierarchicalSelectedBranchId, hierarchicalSelectedDepartmentId]);

  const handleEmployeeCreated = () => {
    setShowAddEmployeeModal(false);
    refetch();
  };

  const handleDepartmentCreated = () => {
    setShowAddDepartmentModal(false);
    refetch();
  };

  const searchParams = useSearchParams();
  const branchParam = searchParams.get('branch');
  const departmentParam = searchParams.get('department');

  // Sync URL params with filter state
  useEffect(() => {
    if (branchParam && parseInt(branchParam) !== hierarchicalSelectedBranchId) {
      setBranch(parseInt(branchParam));
    }
    if (departmentParam && parseInt(departmentParam) !== hierarchicalSelectedDepartmentId) {
      setDepartment(parseInt(departmentParam));
    }
    // If no params but filter is set, maybe we should clear it? 
    // Or if filter is set but no params, we should push params.
  }, [branchParam, departmentParam, setBranch, setDepartment]);

  const sourceData = localData ?? dashboardData;
  const attendanceRows = sourceData?.attendance_rows || [];
  const stats = sourceData?.stats;
  const totalEmployees = stats?.total_employees ?? attendanceRows.length;
  const presentCount = stats?.present_today ?? attendanceRows.filter((row) => row.present).length;
  const leaveCount = attendanceRows.filter((row) => row.leave && !row.present).length;
  const absentCount = stats?.absent_today
    ? Math.max(stats.absent_today - leaveCount, 0)
    : Math.max(totalEmployees - presentCount - leaveCount, 0);

  const presentPct = totalEmployees ? Math.round((presentCount / totalEmployees) * 100) : 0;
  const donutCircumference = 2 * Math.PI * 120;
  const presentArc = totalEmployees ? Math.max((presentCount / totalEmployees) * donutCircumference, presentCount > 0 ? 1 : 0) : 0;
  const absentArc = totalEmployees ? Math.max((absentCount / totalEmployees) * donutCircumference, absentCount > 0 ? 1 : 0) : 0;

  const recentActivities = useMemo(() => {
    return attendanceRows
      .map((row) => {
        const lastEventTime = row.summary?.last_event_time;
        const lastEventType = row.summary?.last_event_type;
        if (!lastEventTime || typeof lastEventType !== 'number') return null;
        return {
          id: row.employee?.id ?? 0,
          name: row.employee?.name || 'Unknown',
          eventTime: lastEventTime,
          eventType: lastEventType,
        };
      })
      .filter((item): item is { id: number; name: string; eventTime: string; eventType: number } => Boolean(item))
      .sort((a, b) => new Date(b.eventTime).getTime() - new Date(a.eventTime).getTime());
  }, [attendanceRows]);

  const earliestArrivals = useMemo(() => {
    return attendanceRows
      .filter((row) => row.check_in)
      .map((row) => ({
        id: row.employee?.id ?? 0,
        name: row.employee?.name || 'Unknown',
        checkIn: row.check_in as string,
      }))
      .sort((a, b) => new Date(a.checkIn).getTime() - new Date(b.checkIn).getTime());
  }, [attendanceRows]);

  const absentEmployees = useMemo(() => {
    return attendanceRows
      .filter((row) => !row.present && !row.leave)
      .map((row) => ({
        id: row.employee?.id ?? 0,
        code: row.employee?.employee_code || '',
        name: row.employee?.name || 'Unknown',
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [attendanceRows]);

  const presentEmployees = useMemo(() => {
    return attendanceRows
      .filter((row) => row.present)
      .map((row) => ({
        id: row.employee?.id ?? 0,
        code: row.employee?.employee_code || '',
        name: row.employee?.name || 'Unknown',
        checkIn: row.check_in,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [attendanceRows]);

  const leaveEmployees = useMemo(() => {
    return attendanceRows
      .filter((row) => row.leave && !row.present)
      .map((row) => ({
        id: row.employee?.id ?? 0,
        code: row.employee?.employee_code || '',
        name: row.employee?.name || 'Unknown',
        duration: row.leave,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [attendanceRows]);

  // Top contributions bar chart data. Uses the dedicated lightweight endpoint
  // (top N only) instead of sorting every attendance row, and falls back to the
  // in-memory rows if that request failed.
  const topWorkers = useMemo(() => {
    if (topContributorsData?.top_contributors?.length) {
      return topContributorsData.top_contributors.slice(0, 10).map((c) => ({
        name: c.employee?.name?.split(' ')[0] || 'Unknown',
        hours: Number((c.worked_minutes / 60).toFixed(1)),
      }));
    }
    return [...attendanceRows]
      .filter(r => r.present)
      .sort((a, b) => b.worked_minutes - a.worked_minutes)
      .slice(0, 10)
      .map(r => ({
        name: r.employee?.name?.split(' ')[0] || 'Unknown',
        hours: Number((r.worked_minutes / 60).toFixed(1))
      }));
  }, [topContributorsData, attendanceRows]);

  if (authLoading || (dashboardLoading && !dashboardData)) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <div className="flex-1 py-8 px-4 sm:px-6 lg:px-8 space-y-8 max-w-7xl mx-auto w-full">
          <div className="flex justify-between items-center mb-6">
            <Skeleton className="h-10 w-48" />
            <Skeleton className="h-10 w-32" />
          </div>
          <Skeleton className="h-12 w-96 mb-6" />
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-32 w-full rounded-xl" />
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-7 gap-6 mt-6">
            <Skeleton className="h-96 w-full lg:col-span-4 rounded-xl" />
            <Skeleton className="h-96 w-full lg:col-span-3 rounded-xl" />
          </div>
        </div>
      </div>
    );
  }

  const eventLabel = (type: number) => {
    const labels: Record<number, string> = {
      0: 'Check-in',
      1: 'Check-out',
      2: 'Break out',
      3: 'Break in',
      4: 'OT in',
      5: 'OT out',
    };
    return labels[type] || 'Event';
  };

  if (!isAuthenticated || !user?.is_admin) {
    if (isAuthenticated && !user?.is_admin) {
      router.push('/employee-dashboard');
      return null;
    }
    return null;
  }

  if (dashboardError && !dashboardData) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <div className="flex-1 flex items-center justify-center px-4">
          <Card className="w-full max-w-md border-destructive/20 shadow-lg">
            <CardHeader>
              <CardTitle className="text-destructive flex items-center gap-2">
                ⚠️ Connection Error
              </CardTitle>
              <CardDescription>{dashboardError}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="text-sm text-muted-foreground bg-muted/50 p-4 rounded-lg border">
                Make sure the backend API is running on:
                <code className="block text-primary mt-2 font-mono bg-background p-1 px-2 rounded border inline-block">http://localhost:8000</code>
              </div>
              <Button className="w-full" variant="outline" onClick={() => window.location.reload()}>
                Retry Connection
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  // Podium config for the Arrivals Leaderboard. Rendered in visual order:
  // 2nd place on the left, 1st place center stage, 3rd on the right.
  const podiumConfig = [
    { rank: 2, item: earliestArrivals[1], height: 'h-24', blockColor: 'bg-slate-100 border border-slate-200/70', rankColor: 'text-slate-500', Icon: Medal, iconColor: 'text-slate-400' },
    { rank: 1, item: earliestArrivals[0], height: 'h-36', blockColor: 'bg-amber-100 border border-amber-200/70', rankColor: 'text-amber-700', Icon: Trophy, iconColor: 'text-amber-500/60' },
    { rank: 3, item: earliestArrivals[2], height: 'h-20', blockColor: 'bg-orange-100 border border-orange-200/70', rankColor: 'text-orange-700', Icon: Award, iconColor: 'text-orange-400/80' },
  ].filter((p) => p.item);

  const podiumFirstName = (name: string) => name.split(' ')[0] || name;
  const formatCheckIn = (checkIn: string) =>
    new Date(checkIn).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="flex-1 px-4 sm:px-6 lg:px-10 py-7 w-full">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-4 mb-9">
        <div>
          <h1 className="font-heading text-[2.5rem] font-semibold leading-none tracking-[-0.5px] text-ink">Overview</h1>
          <p className="font-mono text-xs text-[#7C7460] mt-2 uppercase tracking-[0.02em]">
            Attendance Ledger — {sourceData?.attendance_date ?? dashboardData?.attendance_date ?? 'Today'}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="outline" className="h-9 rounded-[7px] bg-card px-4" onClick={() => setShowAddDepartmentModal(true)}>
            <Plus className="mr-1.5 h-4 w-4" />
            Add Department
          </Button>
          <Button className="h-9 rounded-[7px] bg-ink px-4 text-card hover:bg-ink/90" onClick={() => setShowAddEmployeeModal(true)}>
            <Plus className="mr-1.5 h-4 w-4" />
            Add Employee
          </Button>
        </div>
      </div>

      {/* STAT TICKETS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-9">
        <Ticket
          label="Total Workforce"
          value={String(totalEmployees)}
          meta="Enterprise-wide"
          foot="NO. 001 — HEADCOUNT"
          icon={<Users className="size-[15px]" />}
          iconBg="#EEF0F3"
          iconColor="var(--ink)"
        />
        <Ticket
          label="Present Today"
          value={String(presentCount)}
          meta={`${presentCount && totalEmployees ? Math.round((presentCount / totalEmployees) * 100) : 0}% attendance rate`}
          foot="NO. 002 — CHECKED IN"
          icon={<UserCheck className="size-[15px]" />}
          iconBg="var(--present-soft)"
          iconColor="var(--present)"
          valueColor="text-present"
        />
        <Ticket
          label="On Leave Today"
          value={String(leaveCount)}
          meta="Approved leaves"
          foot="NO. 004 — ON LEAVE"
          icon={<Clock className="size-[15px]" />}
          iconBg="blue-50"
          iconColor="rgb(59 130 246)"
          valueColor="text-blue-600"
        />

        <Ticket
          flag
          stamp="Attend"
          label="Absent Today"
          value={String(absentCount)}
          meta="Requires attention"
          foot="NO. 003 — FLAGGED"
          icon={<UserX className="size-[15px]" />}
          iconBg="#F1D3CF"
          iconColor="var(--absent)"
          valueColor="text-absent"
        />
      </div>

      {/* CONTENT GRID */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.7fr_1fr] gap-5">
        <div className="bg-card border border-line rounded-xl p-6">
          <div className="flex items-start justify-between mb-4">
            <div>
              <h2 className="font-heading text-[1.1875rem] font-semibold leading-snug text-ink">Attendance Exceptions</h2>
              <p className="mt-0.5 text-[0.78125rem] text-muted">Employees who arrived late or left early today</p>
            </div>
            <span className="whitespace-nowrap rounded-full border border-line px-2.5 py-1 font-mono text-[0.6875rem] text-muted">
              Today
            </span>
          </div>

          <Tabs value={exceptionsTab} onValueChange={setExceptionsTab} className="w-full">
            <TabsList
              variant="line"
              className="mb-1 h-auto w-full justify-start gap-7 rounded-none border-b border-line bg-transparent p-0"
            >
              <TabsTrigger
                value="recent"
                className="flex items-center gap-1.5 rounded-none px-0 pb-3 pt-1 text-[0.8125rem] text-muted shadow-none after:bottom-0 after:h-[2px] hover:text-ink data-active:bg-transparent data-active:font-semibold data-active:shadow-none data-active:text-ink data-active:after:bg-ochre"
              >
                Recent Activity
                <span
                  className={cn(
                    'rounded-[10px] px-1.5 py-px font-mono text-[0.65625rem]',
                    exceptionsTab === 'recent' ? 'bg-ochre-soft text-ochre' : 'bg-paper text-muted'
                  )}
                >
                  {recentActivities.length}
                </span>
              </TabsTrigger>
              <TabsTrigger
                value="late"
                className="flex items-center gap-1.5 rounded-none px-0 pb-3 pt-1 text-[0.8125rem] text-muted shadow-none after:bottom-0 after:h-[2px] hover:text-ink data-active:bg-transparent data-active:font-semibold data-active:shadow-none data-active:text-ink data-active:after:bg-ochre"
              >
                Late Arrivals
                <span
                  className={cn(
                    'rounded-[10px] px-1.5 py-px font-mono text-[0.65625rem]',
                    exceptionsTab === 'late' ? 'bg-ochre-soft text-ochre' : 'bg-paper text-muted'
                  )}
                >
                  {lateArrivals.length}
                </span>
              </TabsTrigger>
              <TabsTrigger
                value="early"
                className="flex items-center gap-1.5 rounded-none px-0 pb-3 pt-1 text-[0.8125rem] text-muted shadow-none after:bottom-0 after:h-[2px] hover:text-ink data-active:bg-transparent data-active:font-semibold data-active:shadow-none data-active:text-ink data-active:after:bg-ochre"
              >
                Early Departures
                <span
                  className={cn(
                    'rounded-[10px] px-1.5 py-px font-mono text-[0.65625rem]',
                    exceptionsTab === 'early' ? 'bg-ochre-soft text-ochre' : 'bg-paper text-muted'
                  )}
                >
                  {earlyDepartures.length}
                </span>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="recent" className="flex-1">
              {recentActivities.length === 0 ? (
                <p className="py-6 text-sm text-muted-foreground">No recent activity yet.</p>
              ) : (
                <LedgerTable
                  maxHeight="22rem"
                  head={['Name', 'Event', 'Time']}
                  rows={recentActivities.map((item) => ({
                    key: `${item.id}-${item.eventTime}`,
                    cells: [
                      <span key="name" className="text-ink">{item.name}</span>,
                      <EventBadge key="event" type={item.eventType}>{eventLabel(item.eventType)}</EventBadge>,
                      <span key="time" className="font-mono text-[0.78125rem] text-muted">
                        {new Date(item.eventTime).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                      </span>,
                    ],
                    right: [2],
                  }))}
                />
              )}
            </TabsContent>

            <TabsContent value="late" className="flex-1">
              {lateEarlyLoading ? (
                <p className="py-6 text-sm text-muted-foreground">Loading late arrivals...</p>
              ) : lateArrivals.length === 0 ? (
                <p className="py-6 text-sm text-muted-foreground">No late arrivals today.</p>
              ) : (
                <div className="space-y-4">
                  <LedgerTable
                    maxHeight="22rem"
                    head={['Name', 'Sched', 'Check-In', 'Late']}
                    rows={lateArrivals.map((item, idx) => ({
                      key: `${item.employee?.id}-${idx}`,
                      cells: [
                        <span key="name" className="text-ink">{item.employee?.name || 'Unknown'}</span>,
                        <span key="sched" className="text-muted">
                          {new Date(item.scheduled_arrival).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                        </span>,
                        <span key="in" className="text-absent">
                          {new Date(item.check_in).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                        </span>,
                        <span key="late" className="font-medium text-absent">{item.late_minutes.toFixed(1)}m</span>,
                      ],
                      right: [3],
                    }))}
                  />
                  <Button variant="outline" size="sm" onClick={() => router.push('/attendance/reports/late-arrivals')}>
                    View Late Arrivals Report
                  </Button>
                </div>
              )}
            </TabsContent>

            <TabsContent value="early" className="flex-1">
              {lateEarlyLoading ? (
                <p className="py-6 text-sm text-muted-foreground">Loading early departures...</p>
              ) : earlyDepartures.length === 0 ? (
                <p className="py-6 text-sm text-muted-foreground">No early departures today.</p>
              ) : (
                <div className="space-y-4">
                  <LedgerTable
                    maxHeight="22rem"
                    head={['Name', 'Out', 'Sched', 'Early']}
                    rows={earlyDepartures.map((item, idx) => ({
                      key: `${item.employee?.id}-${idx}`,
                      cells: [
                        <span key="name" className="text-ink">{item.employee?.name || 'Unknown'}</span>,
                        <span key="out" className="text-absent">
                          {new Date(item.check_out).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                        </span>,
                        <span key="sched" className="text-muted">
                          {new Date(item.scheduled_departure).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                        </span>,
                        <span key="early" className="font-medium text-absent">{item.early_minutes.toFixed(1)}m</span>,
                      ],
                      right: [3],
                    }))}
                  />
                  <Button variant="outline" size="sm" onClick={() => router.push('/attendance/reports/early-departures')}>
                    View Early Departures Report
                  </Button>
                </div>
              )}
            </TabsContent>
          </Tabs>
        </div>

        {/* WORKFORCE STATUS DONUT */}
        <div className="bg-card border border-line rounded-xl p-6">
          <div className="flex items-start justify-between mb-4">
            <div>
              <h2 className="font-heading text-[1.1875rem] font-semibold leading-snug text-ink">Workforce Status</h2>
              <p className="mt-0.5 text-[0.78125rem] text-muted">Present vs absent ratio</p>
            </div>
          </div>
          <div className="flex flex-col items-center pb-2 pt-1">
            <div className="relative my-3 mb-6 h-[280px] w-[280px]">
              <svg width="280" height="280" viewBox="0 0 280 280" className="-rotate-90">
                <circle cx="140" cy="140" r="120" fill="none" stroke="#EFEBDF" strokeWidth="30" />
                <circle
                  cx="140" cy="140" r="120" fill="none" stroke="var(--present)" strokeWidth="30"
                  strokeDasharray={`${presentArc} 754`} strokeLinecap="butt"
                />
                {absentArc > 0 && (
                  <circle
                    cx="140" cy="140" r="120" fill="none" stroke="var(--absent)" strokeWidth="30"
                    strokeDasharray={`${absentArc} 754`} strokeDashoffset={`-${presentArc}`} strokeLinecap="butt"
                  />
                )}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="font-mono text-[2.5rem] font-semibold text-ink">{presentPct}%</span>
                <span className="font-mono text-[0.875rem] tracking-[0.06em] text-muted">PRESENT</span>
              </div>
            </div>
            <div className="flex gap-6">
              <div className="flex items-center gap-2 text-[0.78125rem] text-ink">
                <span className="size-[9px] rounded-[2px] bg-present" />
                Present <span className="font-mono text-muted">({presentCount})</span>
              </div>
              <div className="flex items-center gap-2 text-[0.78125rem] text-ink">
                <span className="size-[9px] rounded-[2px] bg-blue-500" />
                On Leave <span className="font-mono text-muted">({leaveCount})</span>
              </div>
              <div className="flex items-center gap-2 text-[0.78125rem] text-ink">
                <span className="size-[9px] rounded-[2px] bg-absent" />
                Absent <span className="font-mono text-muted">({absentCount})</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* TOP CONTRIBUTIONS */}
      <div className="mt-5 bg-card border border-line rounded-xl p-6">
        <div className="flex items-start justify-between mb-4">
          <div>
            <h2 className="font-heading text-[1.1875rem] font-semibold leading-snug text-ink">Top Contributions</h2>
            <p className="mt-0.5 text-[0.78125rem] text-muted">Highest active hours worked today</p>
          </div>
        </div>
        <div className="h-[260px] w-full">
          {topContributorsLoading && topWorkers.length === 0 ? (
            <div className="flex h-full w-full items-center justify-center px-4">
              <Skeleton className="h-56 w-full" />
            </div>
          ) : topWorkers.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={topWorkers} margin={{ top: 20, right: 10, left: 0, bottom: 5 }}>
                <XAxis dataKey="name" stroke="#9AA1AE" fontSize={12} tickLine={false} axisLine={false} />
                <YAxis stroke="#9AA1AE" fontSize={12} tickLine={false} axisLine={false} tickFormatter={(value) => `${value}h`} />
                <ChartTooltip
                  cursor={{ fill: 'transparent' }}
                  contentStyle={{ borderRadius: '8px', border: '1px solid var(--line)', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                />
                <Bar dataKey="hours" radius={[4, 4, 0, 0]} barSize={36}>
                  {topWorkers.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill="#A6782E" />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
              No active work hours recorded yet.
            </div>
          )}
        </div>
      </div>

      {/* ARRIVALS PODIUM + ROSTER */}
      <div className="mt-5 grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-card border border-line rounded-xl p-6">
          <div className="flex items-start justify-between mb-4">
            <div>
              <h2 className="font-heading text-[1.1875rem] font-semibold leading-snug text-ink">Arrivals Podium</h2>
              <p className="mt-0.5 text-[0.78125rem] text-muted">Today&apos;s earliest birds, in order of who beat the alarm clock</p>
            </div>
          </div>
          {earliestArrivals.length === 0 ? (
            <p className="text-sm text-muted-foreground">No check-ins yet.</p>
          ) : (
            <div className="space-y-5">
              <div className="flex items-end gap-2 pt-1 sm:gap-3">
                {podiumConfig.map(({ rank, item, height, blockColor, rankColor, Icon, iconColor }) => (
                  <div key={rank} className="flex min-w-0 flex-1 flex-col items-center gap-2">
                    <Icon className={`h-7 w-7 ${iconColor}`} />
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-100 to-indigo-100 text-sm font-bold text-blue-700">
                      {(item.name || '?').charAt(0).toUpperCase()}
                    </div>
                    <span className="max-w-full truncate px-1 text-center text-sm font-semibold leading-tight">
                      {podiumFirstName(item.name)}
                    </span>
                    <span className="text-xs font-medium text-emerald-600">
                      {formatCheckIn(item.checkIn)}
                    </span>
                    <div className={`flex w-full ${height} ${blockColor} items-start justify-center rounded-t-xl pt-2`}>
                      <span className={`text-xl font-black ${rankColor}`}>#{rank}</span>
                    </div>
                  </div>
                ))}
              </div>

              {earliestArrivals.length > 3 && (
                <div className="border-t pt-3">
                  <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    The rest of the crew
                  </p>
                  <div className="max-h-[180px] space-y-1.5 overflow-y-auto pr-1">
                    {earliestArrivals.slice(3).map((item, idx) => (
                      <div
                        key={`${item.id}-${idx}`}
                        className="flex items-center justify-between rounded-md even:bg-[#F6F2E9] px-2 py-1 text-sm"
                      >
                        <span className="truncate font-medium">{item.name}</span>
                        <span className="ml-2 shrink-0 font-medium text-emerald-600">
                          {formatCheckIn(item.checkIn)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="bg-card border border-line rounded-xl p-6">
          <div className="flex items-start justify-between mb-4">
            <div>
              <h2 className="font-heading text-[1.1875rem] font-semibold leading-snug text-ink">Attendance Roster</h2>
              <p className="mt-0.5 text-[0.78125rem] text-muted">Who&apos;s in and who&apos;s not today</p>
            </div>
            <span className="whitespace-nowrap rounded-full border border-line px-2.5 py-1 font-mono text-[0.6875rem] text-muted">
              {presentEmployees.length} / {totalEmployees}
            </span>
          </div>

          <Tabs defaultValue="present" className="w-full">
            <TabsList className="grid w-full grid-cols-3 gap-1 rounded-lg bg-muted/10 p-1">
              <TabsTrigger value="present" className="flex items-center gap-1.5 rounded-md text-[0.8125rem]">
                Present
                <span className="rounded-full bg-present-soft px-1.5 py-px font-mono text-[0.65625rem] text-present">
                  {presentEmployees.length}
                </span>
              </TabsTrigger>
              <TabsTrigger value="leave" className="flex items-center gap-1.5 rounded-md text-[0.8125rem]">
                On Leave
                <span className="rounded-full bg-blue-50 px-1.5 py-px font-mono text-[0.65625rem] text-blue-600">
                  {leaveEmployees.length}
                </span>
              </TabsTrigger>
              <TabsTrigger value="absent" className="flex items-center gap-1.5 rounded-md text-[0.8125rem]">
                Absent
                <span className="rounded-full bg-absent-soft px-1.5 py-px font-mono text-[0.65625rem] text-absent">
                  {absentEmployees.length}
                </span>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="present" className="mt-3">
              {presentEmployees.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">No check-ins yet today.</p>
              ) : (
                <div className="max-h-[500px] space-y-1.5 overflow-y-auto pr-1">
                  {presentEmployees.map((item) => (
                    <div key={item.id} className="flex items-center gap-3 rounded-md even:bg-[#F6F2E9] px-2 py-2 text-sm">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-present-soft text-xs font-bold text-present">
                        {(item.name || '?').charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{item.name}</span>
                        {item.code && <span className="text-xs text-muted-foreground">{item.code}</span>}
                      </div>
                      <span className="shrink-0 text-xs font-medium text-present">
                        {item.checkIn ? formatCheckIn(item.checkIn) : '—'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </TabsContent>

            <TabsContent value="leave" className="mt-3">
              {leaveEmployees.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">No employees on leave today.</p>
              ) : (
                <div className="max-h-[500px] space-y-1.5 overflow-y-auto pr-1">
                  {leaveEmployees.map((item) => (
                    <div key={item.id} className="flex items-center gap-3 rounded-md even:bg-[#F6F2E9] px-2 py-2 text-sm">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-50 text-xs font-bold text-blue-600">
                        {(item.name || '?').charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{item.name}</span>
                        {item.code && <span className="text-xs text-muted-foreground">{item.code}</span>}
                      </div>
                      <span className="shrink-0 text-xs font-medium text-blue-600">
                        {item.duration === 'full' ? 'Full day' : item.duration === 'am' ? 'AM half' : 'PM half'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </TabsContent>

            <TabsContent value="absent" className="mt-3">
              {absentEmployees.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-center">
                  <p className="text-2xl">🎉</p>
                  <p className="mt-2 text-sm text-muted-foreground">Perfect attendance &mdash; everyone&apos;s here!</p>
                </div>
              ) : (
                <div className="max-h-[500px] space-y-1.5 overflow-y-auto pr-1">
                  {absentEmployees.map((item) => (
                    <div key={item.id} className="flex items-center gap-3 rounded-md even:bg-[#F6F2E9] px-2 py-2 text-sm">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-absent-soft text-xs font-bold text-absent">
                        {(item.name || '?').charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{item.name}</span>
                        {item.code && <span className="text-xs text-muted-foreground">{item.code}</span>}
                      </div>
                      <span className="shrink-0 text-xs font-medium text-absent">Absent</span>
                    </div>
                  ))}
                </div>
              )}
            </TabsContent>
          </Tabs>
        </div>
      </div>

      <AddEmployeeModal isOpen={showAddEmployeeModal} onClose={() => setShowAddEmployeeModal(false)} onSuccess={handleEmployeeCreated} />
      <AddDepartmentModal isOpen={showAddDepartmentModal} onClose={() => setShowAddDepartmentModal(false)} onSuccess={handleDepartmentCreated} />

    </div>
  );
}

function EventBadge({ type, children }: { type: number; children: React.ReactNode }) {
  const styles: Record<number, string> = {
    0: 'bg-present-soft text-present',
    1: 'bg-absent-soft text-absent',
    2: 'bg-ochre-soft text-ochre',
    3: 'bg-present-soft text-present',
    4: 'bg-ochre-soft text-ochre',
    5: 'bg-ochre-soft text-ochre',
  };
  return (
    <span
      className={cn(
        'inline-block rounded-[5px] px-2 py-0.5 font-mono text-[0.6875rem] font-semibold tracking-[0.02em]',
        styles[type] ?? 'bg-muted text-muted-foreground'
      )}
    >
      {children}
    </span>
  );
}

function LedgerTable({
  head,
  rows,
  right = [],
  maxHeight,
}: {
  head: string[];
  rows: { key: string; cells: React.ReactNode[] }[];
  right?: number[];
  maxHeight?: string;
}) {
  const table = (
    <table className="mt-2 w-full border-separate border-spacing-0">
      <thead>
        <tr>
          {head.map((h, i) => (
            <th
              key={h}
              className={cn(
                'border-b border-line px-1.5 py-2 text-left font-mono text-[0.625rem] font-medium uppercase tracking-[0.1em] text-[#9AA1AE]',
                right.includes(i) && 'text-right',
                maxHeight && 'sticky top-0 bg-card'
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
  );
  return maxHeight ? (
    <div className="overflow-y-auto" style={{ maxHeight }}>
      {table}
    </div>
  ) : (
    table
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
  valueColor = 'text-ink',
  flag = false,
  stamp,
}: {
  label: string;
  value: string | number;
  valueSuffix?: string;
  meta?: string;
  foot?: string;
  icon: React.ReactNode;
  iconBg: string;
  iconColor: string;
  valueColor?: string;
  flag?: boolean;
  stamp?: string;
}) {
  return (
    <div>
      <div
        className={cn(
          'relative rounded-t-[10px] border border-line border-b-0 bg-card px-5 pb-4 pt-5',
          flag && 'border-[#D9BFB2] bg-absent-soft'
        )}
      >
        {stamp && (
          <span className="absolute right-4 top-3.5 -rotate-[8deg] rounded border-[1.5px] border-absent px-1.5 py-px font-mono text-[0.59375rem] font-semibold uppercase tracking-[0.12em] text-absent">
            {stamp}
          </span>
        )}
        <div className="flex items-start justify-between">
          <span className={cn('text-[0.8125rem] font-medium text-muted', flag && 'text-[#6E3123]')}>{label}</span>
          <span
            className="flex size-[30px] shrink-0 items-center justify-center rounded-full"
            style={{ background: iconBg, color: iconColor }}
          >
            {icon}
          </span>
        </div>
        <div className={cn('mt-3.5 font-mono text-[2.375rem] font-semibold leading-none tracking-[-1px]', valueColor)}>
          {value}
          {valueSuffix && <span className="text-[1.1875rem] font-semibold">{valueSuffix}</span>}
        </div>
        {meta && <div className={cn('mt-1.5 text-xs text-muted', flag && 'text-[#6E3123]')}>{meta}</div>}
      </div>
      <div className={cn('ticket-perf', flag && 'ticket-perf-flag')} />
      <div
        className={cn(
          'rounded-b-[10px] border border-line border-t-0 bg-card px-5 py-2.5 font-mono text-[0.65625rem] tracking-[0.03em] text-muted',
          flag && 'border-[#D9BFB2] bg-absent-soft text-[#6E3123]'
        )}
      >
        {foot}
      </div>
    </div>
  );
}
