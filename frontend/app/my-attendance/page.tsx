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
import { ChevronLeft, ChevronRight, Clock, CheckCircle2, XCircle, CalendarDays, TrendingUp, Target } from 'lucide-react';

interface DayRecord {
  date: string;
  present: boolean;
  first_check_in: string | null;
  last_check_out: string | null;
  worked_minutes: number;
}

interface MonthlyData {
  month: string;
  days: DayRecord[];
  summary: {
    present_days: number;
    total_worked_hours: number;
    total_days: number;
  };
}

export default function MyAttendancePage() {
  const router = useRouter();
  const { isAuthenticated, loading: authLoading, user } = useAuth();
  const [data, setData] = useState<MonthlyData | null>(null);
  const [loading, setLoading] = useState(true);
  const [currentMonth, setCurrentMonth] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });

  useEffect(() => {
    if (!authLoading && !isAuthenticated) router.push('/login');
  }, [authLoading, isAuthenticated, router]);

  useEffect(() => {
    if (!isAuthenticated || !user) return;
    let cancelled = false;
    setLoading(true);
    apiClient.employeeAttendance.monthly(currentMonth)
      .then((res) => { if (!cancelled) setData(res); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [isAuthenticated, user, currentMonth]);

  const navigateMonth = (delta: number) => {
    const [y, m] = currentMonth.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setCurrentMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };

  const monthLabel = (() => {
    const [y, m] = currentMonth.split('-').map(Number);
    return new Date(y, m - 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  })();

  if (authLoading || (!data && loading)) {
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

  const presentDays = data?.summary?.present_days || 0;
  const totalHours = data?.summary?.total_worked_hours || 0;
  const totalDays = data?.summary?.total_days || 0;
  const absentDays = totalDays - presentDays;

  return (
    <div className="flex-1 py-8 px-4 sm:px-6 lg:px-8 space-y-8 w-full">
      {/* Header */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">
            My Attendance
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Attendance records for {monthLabel}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => navigateMonth(-1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="font-mono text-sm min-w-[120px] text-center font-medium">{monthLabel}</span>
          <Button variant="outline" size="sm" onClick={() => navigateMonth(1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
        <StatCard
          title="Days Present"
          value={presentDays}
          desc={`of ${totalDays} days in ${monthLabel}`}
          icon={<Target className="h-5 w-5" />}
          color="emerald"
        />
        <StatCard
          title="Total Hours"
          value={`${totalHours}h`}
          desc="Total worked this month"
          icon={<Clock className="h-5 w-5" />}
          color="blue"
        />
        <StatCard
          title="Days Absent"
          value={absentDays}
          desc="Working days missed"
          icon={<CalendarDays className="h-5 w-5" />}
          color="amber"
        />
      </div>

      {/* Daily Attendance Table */}
      <Card className="shadow-sm border-border/50">
        <CardHeader className="border-b border-border/60">
          <CardTitle>Daily Attendance</CardTitle>
          <CardDescription>Day-by-day attendance for {monthLabel}</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {data?.days && data.days.length > 0 ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="hidden md:table-cell">Check In</TableHead>
                    <TableHead className="hidden md:table-cell">Check Out</TableHead>
                    <TableHead className="text-right">Hours</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.days.map((day) => (
                    <TableRow key={day.date} className="transition-colors hover:bg-muted/50">
                      <TableCell className="font-medium whitespace-nowrap">
                        {new Date(day.date + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
                      </TableCell>
                      <TableCell>
                        {day.present ? (
                          <Badge className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-0 font-normal shadow-none">Present</Badge>
                        ) : (
                          <Badge variant="secondary" className="font-normal shadow-none">Absent</Badge>
                        )}
                      </TableCell>
                      <TableCell className="hidden md:table-cell text-muted-foreground whitespace-nowrap">
                        {day.first_check_in ? new Date(day.first_check_in).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                      </TableCell>
                      <TableCell className="hidden md:table-cell text-muted-foreground whitespace-nowrap">
                        {day.last_check_out ? new Date(day.last_check_out).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm">
                        {day.worked_minutes > 0 ? `${(day.worked_minutes / 60).toFixed(1)}h` : '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <div className="flex min-h-[18rem] flex-col items-center justify-center gap-3 px-6 py-12 text-center">
              <CalendarDays className="h-10 w-10 text-muted-foreground/60" />
              <div>
                <h3 className="text-lg font-semibold">No attendance records</h3>
                <p className="text-sm text-muted-foreground">No data available for this month.</p>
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
