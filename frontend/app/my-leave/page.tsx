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
import { CalendarOff, Plus, ClipboardList, CheckCircle2, Clock, XCircle } from 'lucide-react';

interface LeaveBalance {
  id: number;
  leave_type: { id: number; name: string; code: string };
  year: number;
  allocated_days: number;
  used_days: number;
  available_days: number;
}

interface LeaveRequest {
  id: number;
  leave_type: { id: number; name: string };
  start_date: string;
  end_date: string;
  leave_duration: string;
  days: number;
  reason: string;
  status: string;
  created_at: string;
}

export default function MyLeavePage() {
  const router = useRouter();
  const { isAuthenticated, loading: authLoading, user } = useAuth();
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    leave_type_id: '',
    start_date: '',
    end_date: '',
    leave_duration: 'full',
    reason: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  useEffect(() => {
    if (!authLoading && !isAuthenticated) router.push('/login');
  }, [authLoading, isAuthenticated, router]);

  useEffect(() => {
    if (!isAuthenticated || !user) return;
    let cancelled = false;
    setLoading(true);
    Promise.all([apiClient.myLeave.balances(), apiClient.myLeave.requests()])
      .then(([b, r]) => {
        if (!cancelled) {
          setBalances(b.balances || []);
          setRequests(r.results || []);
        }
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [isAuthenticated, user]);

  const refreshData = async () => {
    const [b, r] = await Promise.all([apiClient.myLeave.balances(), apiClient.myLeave.requests()]);
    setBalances(b.balances || []);
    setRequests(r.results || []);
  };

  const handleSubmit = async () => {
    if (!form.leave_type_id || !form.start_date) return;
    setSubmitting(true);
    setSubmitError('');
    try {
      await apiClient.myLeave.submitRequest({
        leave_type_id: parseInt(form.leave_type_id),
        start_date: form.start_date,
        end_date: form.end_date || undefined,
        leave_duration: form.leave_duration,
        reason: form.reason,
      });
      setShowForm(false);
      setForm({ leave_type_id: '', start_date: '', end_date: '', leave_duration: 'full', reason: '' });
      await refreshData();
    } catch (err: any) {
      setSubmitError(err?.message || 'Failed to submit leave request');
    } finally {
      setSubmitting(false);
    }
  };

  const statusColor = (s: string) => {
    if (s === 'approved') return 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400';
    if (s === 'rejected') return 'bg-red-500/10 text-red-600 dark:text-red-400';
    if (s === 'pending') return 'bg-amber-500/10 text-amber-600 dark:text-amber-400';
    return 'bg-muted text-muted-foreground';
  };

  const totalAllocated = balances.reduce((sum, b) => sum + b.allocated_days, 0);
  const totalUsed = balances.reduce((sum, b) => sum + b.used_days, 0);
  const totalAvailable = balances.reduce((sum, b) => sum + b.available_days, 0);
  const pendingCount = requests.filter((r) => r.status === 'pending').length;

  if (authLoading || loading) {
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

  return (
    <div className="flex-1 py-8 px-4 sm:px-6 lg:px-8 space-y-8 w-full">
      {/* Header */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">
            My Leave
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage your leave requests and view balances
          </p>
        </div>
        <Button onClick={() => setShowForm(!showForm)} size="sm">
          <Plus className="h-4 w-4 mr-1" />
          Request Leave
        </Button>
      </div>

      {/* New Leave Request Form */}
      {showForm && (
        <Card className="shadow-sm border-border/50">
          <CardHeader className="border-b border-border/60">
            <CardTitle>New Leave Request</CardTitle>
            <CardDescription>Submit a new leave request for approval</CardDescription>
          </CardHeader>
          <CardContent className="pt-6 space-y-4">
            {submitError && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 text-sm text-red-600 dark:text-red-400">
                {submitError}
              </div>
            )}
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-foreground">Leave Type</label>
                <select
                  className="w-full h-10 rounded-lg border border-border bg-background px-3 text-sm"
                  value={form.leave_type_id}
                  onChange={(e) => setForm({ ...form, leave_type_id: e.target.value })}
                >
                  <option value="">Select type...</option>
                  {balances.map((b) => (
                    <option key={b.leave_type.id} value={b.leave_type.id}>
                      {b.leave_type.name} ({b.available_days}d available)
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-foreground">Duration</label>
                <select
                  className="w-full h-10 rounded-lg border border-border bg-background px-3 text-sm"
                  value={form.leave_duration}
                  onChange={(e) => setForm({ ...form, leave_duration: e.target.value })}
                >
                  <option value="full">Full day</option>
                  <option value="am">Half day (morning)</option>
                  <option value="pm">Half day (afternoon)</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-foreground">Start Date</label>
                <input
                  type="date"
                  className="w-full h-10 rounded-lg border border-border bg-background px-3 text-sm"
                  value={form.start_date}
                  onChange={(e) => setForm({ ...form, start_date: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-foreground">End Date</label>
                <input
                  type="date"
                  className="w-full h-10 rounded-lg border border-border bg-background px-3 text-sm"
                  value={form.end_date}
                  onChange={(e) => setForm({ ...form, end_date: e.target.value })}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-foreground">Reason</label>
              <textarea
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm min-h-[80px]"
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
              />
            </div>
            <div className="flex gap-2 pt-2">
              <Button onClick={handleSubmit} disabled={submitting || !form.leave_type_id || !form.start_date}>
                {submitting ? 'Submitting...' : 'Submit Request'}
              </Button>
              <Button variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Balance Overview */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
        <StatCard
          title="Available"
          value={totalAvailable}
          desc="Days remaining"
          icon={<CheckCircle2 className="h-5 w-5" />}
          color="emerald"
        />
        <StatCard
          title="Used"
          value={totalUsed}
          desc="Days taken this year"
          icon={<Clock className="h-5 w-5" />}
          color="blue"
        />
        <StatCard
          title="Allocated"
          value={totalAllocated}
          desc="Total days allocated"
          icon={<CalendarOff className="h-5 w-5" />}
          color="amber"
        />
      </div>

      {/* Leave Balances by Type */}
      {balances.length > 0 && (
        <Card className="shadow-sm border-border/50">
          <CardHeader className="border-b border-border/60">
            <CardTitle>Leave Balances</CardTitle>
            <CardDescription>Breakdown by leave type</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Leave Type</TableHead>
                    <TableHead className="text-right">Allocated</TableHead>
                    <TableHead className="text-right">Used</TableHead>
                    <TableHead className="text-right">Available</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {balances.map((b) => (
                    <TableRow key={b.id} className="transition-colors hover:bg-muted/50">
                      <TableCell className="font-medium">{b.leave_type.name}</TableCell>
                      <TableCell className="text-right">{b.allocated_days}d</TableCell>
                      <TableCell className="text-right">{b.used_days}d</TableCell>
                      <TableCell className="text-right font-medium">
                        <span className={b.available_days > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}>
                          {b.available_days}d
                        </span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Leave Requests */}
      <Card className="shadow-sm border-border/50">
        <CardHeader className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border-b border-border/60">
          <div>
            <CardTitle className="flex items-center gap-2">
              <ClipboardList className="h-5 w-5" />
              Leave Requests
            </CardTitle>
            <CardDescription>
              {requests.length} total — {pendingCount} pending
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {requests.length === 0 ? (
            <div className="flex min-h-[18rem] flex-col items-center justify-center gap-3 px-6 py-12 text-center">
              <ClipboardList className="h-10 w-10 text-muted-foreground/60" />
              <div>
                <h3 className="text-lg font-semibold">No leave requests</h3>
                <p className="text-sm text-muted-foreground">You haven't submitted any leave requests yet.</p>
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Type</TableHead>
                    <TableHead>Dates</TableHead>
                    <TableHead className="text-center">Days</TableHead>
                    <TableHead className="text-center">Duration</TableHead>
                    <TableHead className="text-center">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {requests.map((r) => (
                    <TableRow key={r.id} className="transition-colors hover:bg-muted/50">
                      <TableCell className="font-medium">{r.leave_type.name}</TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-sm">
                        {r.start_date}
                        {r.end_date !== r.start_date && ` → ${r.end_date}`}
                      </TableCell>
                      <TableCell className="text-center">{r.days}</TableCell>
                      <TableCell className="text-center">
                        {r.leave_duration === 'full' ? 'Full day' : r.leave_duration.toUpperCase()}
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge className={`${statusColor(r.status)} border-0 font-normal shadow-none`}>
                          {r.status}
                        </Badge>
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
