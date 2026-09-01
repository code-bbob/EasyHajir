'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/hooks/useAuth';
import { apiClient } from '@/lib/api-client';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Clock, Target, CalendarOff, TrendingUp } from 'lucide-react';

interface EmployeeStats {
  present_days: number;
  absent_days: number;
  total_worked_hours: number;
  current_month: string;
}

interface EmployeeData {
  employee: any;
  today_attendance: any;
  stats: EmployeeStats;
  recent_history: any[];
}

export default function EmployeeDashboard() {
  const { user, loading: authLoading, isAuthenticated } = useAuth();
  const router = useRouter();
  const [data, setData] = useState<EmployeeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      router.push('/login');
    } else if (!authLoading && isAuthenticated && user?.is_admin) {
      router.push('/');
    }
  }, [authLoading, isAuthenticated, user, router]);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const result = await apiClient.dashboard.getEmployeeDashboard();
        setData(result);
      } catch (err: any) {
        setError(err.message || 'Failed to load dashboard data');
      } finally {
        setLoading(false);
      }
    };

    if (isAuthenticated && !user?.is_admin) {
      fetchData();
    }
  }, [isAuthenticated, user]);

  if (authLoading || (loading && !error)) {
    return (
      <div className="flex-1 py-8 px-4 sm:px-6 lg:px-8 space-y-6 max-w-7xl mx-auto w-full">
        <Skeleton className="h-10 w-1/3 mb-6" />
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          <Skeleton className="h-32 w-full" />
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
        <div className="text-center p-6 bg-card rounded-xl shadow-lg border border-border max-w-md">
          <h2 className="text-xl font-bold text-foreground mb-2">Error Loading Dashboard</h2>
          <p className="text-muted-foreground mb-4">{error}</p>
          <button
            onClick={() => window.location.reload()}
            className="bg-primary hover:bg-primary/90 text-primary-foreground font-medium py-2 px-6 rounded-lg transition-colors"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const { employee, today_attendance, stats, recent_history } = data || {};

  return (
    <div className="flex-1 py-8 px-4 sm:px-6 lg:px-8 space-y-8 w-full">
      {/* Header */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">
            Hello, {employee?.name?.split(' ')[0] || 'There'}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Here's what's happening with your attendance today.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {today_attendance?.present ? (
            <Badge className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-0 text-sm px-3 py-1">
              Present
            </Badge>
          ) : (
            <Badge variant="secondary" className="text-sm px-3 py-1">
              Not Arrived
            </Badge>
          )}
        </div>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
        <StatCard
          title="Time Logged"
          value={`${stats?.total_worked_hours || 0}h`}
          desc={`Total this ${stats?.current_month}`}
          icon={<Clock className="h-5 w-5" />}
          color="blue"
        />
        <StatCard
          title="Days Present"
          value={stats?.present_days || 0}
          desc={`Active days in ${stats?.current_month}`}
          icon={<Target className="h-5 w-5" />}
          color="emerald"
        />
        <StatCard
          title="Days Absent"
          value={stats?.absent_days || 0}
          desc={`Missed in ${stats?.current_month}`}
          icon={<CalendarOff className="h-5 w-5" />}
          color="amber"
        />
        <StatCard
          title="Avg Daily"
          value={(stats && stats.present_days > 0) ? `${(stats.total_worked_hours / stats.present_days).toFixed(1)}h` : '0h'}
          desc="Average hours per day"
          icon={<TrendingUp className="h-5 w-5" />}
          color="indigo"
        />
      </div>

      {/* Recent Activity Table */}
      <Card className="shadow-sm border-border/50">
        <CardHeader className="border-b border-border/60">
          <CardTitle>Recent Activity</CardTitle>
          <CardDescription>Your attendance log for the last 7 days</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden md:table-cell">First In</TableHead>
                  <TableHead className="hidden md:table-cell">Last Out</TableHead>
                  <TableHead className="text-right">Hours</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recent_history && recent_history.length > 0 ? (
                  recent_history.map((record, index) => (
                    <TableRow key={index} className="transition-colors hover:bg-muted/50">
                      <TableCell className="font-medium">
                        {new Date(record.attendance_date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
                      </TableCell>
                      <TableCell>
                        {record.present ? (
                          <Badge className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-0 font-normal shadow-none">Present</Badge>
                        ) : (
                          <Badge variant="secondary" className="font-normal shadow-none">Absent</Badge>
                        )}
                      </TableCell>
                      <TableCell className="hidden md:table-cell text-muted-foreground">
                        {record.first_check_in ? new Date(record.first_check_in).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                      </TableCell>
                      <TableCell className="hidden md:table-cell text-muted-foreground">
                        {record.last_check_out ? new Date(record.last_check_out).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm">
                        {(record.worked_minutes / 60).toFixed(1)}h
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center py-12 text-muted-foreground">
                      No recent attendance records found.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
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
  color: 'amber' | 'emerald' | 'blue' | 'indigo';
}) {
  const colorMap = {
    amber: 'bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-100 dark:border-amber-500/20',
    emerald: 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-100 dark:border-emerald-500/20',
    blue: 'bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-100 dark:border-blue-500/20',
    indigo: 'bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-100 dark:border-indigo-500/20',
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
