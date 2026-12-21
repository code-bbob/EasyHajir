'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarCheck, CalendarClock, CalendarOff, ClipboardList, Hourglass, Loader2, Plus } from 'lucide-react';
import { useAuth } from '@/lib/hooks/useAuth';
import { apiClient } from '@/lib/api-client';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { EmptyState, LineTabs, Meter, PageHeader, Panel, Pill, Ticket } from '@/components/ledger';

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
  rejected_reason?: string;
  created_at: string;
}

type Tab = 'all' | 'pending' | 'approved' | 'rejected';

const STATUS_TONE: Record<string, 'ochre' | 'present' | 'absent' | 'muted'> = {
  pending: 'ochre',
  approved: 'present',
  rejected: 'absent',
  cancelled: 'muted',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function prettyRange(start: string, end: string) {
  const [y1, m1, d1] = start.split('-').map(Number);
  const [y2, m2, d2] = end.split('-').map(Number);
  const a = `${MONTHS[m1 - 1]} ${d1}`;
  if (start === end) return `${a}, ${y1}`;
  if (y1 === y2 && m1 === m2) return `${a} – ${d2}, ${y1}`;
  return `${a} – ${MONTHS[m2 - 1]} ${d2}, ${y2}`;
}

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const fieldCls =
  'h-9 w-full rounded-[7px] border border-line bg-card px-3 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-ochre/30';
const labelCls = 'mb-1.5 block font-mono text-[0.625rem] font-semibold uppercase tracking-[0.1em] text-muted';

export default function MyLeavePage() {
  const router = useRouter();
  const { isAuthenticated, loading: authLoading, user } = useAuth();
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [tab, setTab] = useState<Tab>('all');
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [form, setForm] = useState({ leave_type_id: '', start_date: '', end_date: '', leave_duration: 'full', reason: '' });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  useEffect(() => {
    if (!authLoading && !isAuthenticated) router.push('/login');
  }, [authLoading, isAuthenticated, router]);

  useEffect(() => {
    if (!isAuthenticated || !user) return;
    let cancelled = false;
    Promise.all([apiClient.myLeave.balances(), apiClient.myLeave.requests()])
      .then(([b, r]) => {
        if (cancelled) return;
        setBalances(b.balances || []);
        setRequests(r.results || []);
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [isAuthenticated, user, reloadKey]);

  const selectedBalance = balances.find((b) => String(b.leave_type.id) === form.leave_type_id);
  const requestedDays = (() => {
    if (!form.start_date) return 0;
    const end = form.end_date || form.start_date;
    const ms = new Date(end).getTime() - new Date(form.start_date).getTime();
    const n = Math.floor(ms / 86400000) + 1;
    return n > 0 ? (form.leave_duration === 'full' ? n : 0.5) : 0;
  })();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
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
      setOpen(false);
      setForm({ leave_type_id: '', start_date: '', end_date: '', leave_duration: 'full', reason: '' });
      setNotice('Request sent. You will see it here once your admin approves it.');
      setTab('pending');
      setReloadKey((k) => k + 1);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to submit leave request');
    } finally {
      setSubmitting(false);
    }
  };

  const totalAllocated = balances.reduce((s, b) => s + b.allocated_days, 0);
  const totalUsed = balances.reduce((s, b) => s + b.used_days, 0);
  const totalAvailable = balances.reduce((s, b) => s + b.available_days, 0);
  const pending = requests.filter((r) => r.status === 'pending');
  const today = todayIso();
  const next = requests
    .filter((r) => r.status === 'approved' && r.end_date >= today)
    .sort((a, b) => a.start_date.localeCompare(b.start_date))[0];
  const visible = requests.filter((r) => tab === 'all' || r.status === tab);
  const year = balances[0]?.year ?? new Date().getFullYear();

  if (authLoading || loading) {
    return (
      <div className="flex-1 px-4 sm:px-6 lg:px-10 py-7 w-full space-y-6">
        <Skeleton className="h-12 w-56" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-36 w-full" />)}
        </div>
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="flex-1 px-4 sm:px-6 lg:px-10 py-7 w-full">
      <PageHeader
        title="My Leave"
        eyebrow={`Leave balance — ${year}`}
        actions={
          <Button className="h-9 rounded-[7px] bg-ink px-4 text-card hover:bg-ink/90" onClick={() => setOpen(true)}>
            <Plus className="mr-1.5 h-4 w-4" /> Request leave
          </Button>
        }
      />

      {notice && (
        <div className="mb-6 flex items-center justify-between gap-3 rounded-xl border border-present/30 bg-present-soft px-4 py-3 text-sm text-present">
          {notice}
          <button onClick={() => setNotice(null)} className="font-mono text-xs opacity-70 hover:opacity-100">Dismiss</button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-9">
        <Ticket
          label="Days available"
          value={totalAvailable}
          meta={`of ${totalAllocated} allocated this year`}
          foot="NO. 001 — AVAILABLE"
          icon={<CalendarCheck className="size-[15px]" />}
          iconBg="var(--present-soft)"
          iconColor="var(--present)"
          valueColor="text-present"
        />
        <Ticket
          label="Days used"
          value={totalUsed}
          meta="Only working days are counted"
          foot="NO. 002 — USED"
          icon={<CalendarOff className="size-[15px]" />}
          iconBg="var(--ochre-soft)"
          iconColor="var(--ochre)"
          valueColor="text-ochre"
        />
        <Ticket
          label="Waiting for approval"
          value={pending.length}
          meta={pending.length ? 'Your admin has been notified' : 'Nothing pending'}
          foot="NO. 003 — PENDING"
          icon={<Hourglass className="size-[15px]" />}
          iconBg="#EEF0F3"
          iconColor="var(--ink)"
          onClick={() => setTab('pending')}
        />
        <Ticket
          compact
          label="Next leave"
          value={next ? prettyRange(next.start_date, next.end_date).replace(/, \d{4}$/, '') : '—'}
          meta={next ? `${next.leave_type.name} · ${next.days} day${next.days === 1 ? '' : 's'}` : 'No upcoming leave'}
          foot="NO. 004 — UPCOMING"
          icon={<CalendarClock className="size-[15px]" />}
          iconBg="#EEF0F3"
          iconColor="var(--ink)"
        />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] gap-5">
        <Panel title="Balances" subtitle="Days left of days allocated">
          {balances.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">No leave has been allocated to you yet.</p>
          ) : (
            <ul className="space-y-4">
              {balances.map((b) => {
                const low = b.allocated_days > 0 && b.available_days <= Math.max(1, b.allocated_days * 0.2);
                return (
                  <li key={b.id}>
                    <div className="mb-1.5 flex items-baseline justify-between">
                      <span className="text-[0.875rem] text-ink">{b.leave_type.name}</span>
                      <span className={cn('font-mono text-[0.9375rem] font-semibold', low ? 'text-absent' : 'text-ink')}>
                        {b.available_days}
                        <span className="text-[0.75rem] font-normal text-muted"> / {b.allocated_days} days</span>
                      </span>
                    </div>
                    <Meter value={b.used_days} max={b.allocated_days} tone={low ? 'absent' : 'ochre'} />
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <Panel title="My requests" subtitle={`${requests.length} this year`}>
          <LineTabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'all', label: 'All', count: requests.length },
              { value: 'pending', label: 'Pending', count: pending.length },
              { value: 'approved', label: 'Approved', count: requests.filter((r) => r.status === 'approved').length },
              { value: 'rejected', label: 'Rejected', count: requests.filter((r) => r.status === 'rejected').length },
            ]}
          />
          {visible.length === 0 ? (
            <EmptyState icon={<ClipboardList className="h-10 w-10" />} title="No requests">
              {tab === 'all' ? 'Requests you send will show up here.' : `You have no ${tab} requests.`}
            </EmptyState>
          ) : (
            <ul className="divide-y divide-line">
              {visible.map((r) => {
                const [, m, d] = r.start_date.split('-');
                return (
                  <li key={r.id} className="flex items-start gap-4 py-3.5">
                    <div className="w-11 shrink-0 rounded-[7px] border border-line bg-paper/50 py-1 text-center">
                      <p className="font-mono text-base font-semibold leading-tight text-ink">{Number(d)}</p>
                      <p className="font-mono text-[0.625rem] uppercase text-muted">{MONTHS[Number(m) - 1]}</p>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[0.875rem] text-ink">
                        {r.leave_type.name}
                        <span className="ml-2 font-mono text-[0.75rem] text-muted">{r.days}d · {prettyRange(r.start_date, r.end_date)}</span>
                      </p>
                      {(r.reason || r.rejected_reason) && (
                        <p className="mt-0.5 truncate text-[0.75rem] text-muted">
                          {r.status === 'rejected' && r.rejected_reason ? `Admin: ${r.rejected_reason}` : `“${r.reason}”`}
                        </p>
                      )}
                    </div>
                    <Pill tone={STATUS_TONE[r.status] ?? 'muted'}>{r.status[0].toUpperCase() + r.status.slice(1)}</Pill>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg rounded-xl border-line bg-card">
          <DialogHeader>
            <DialogTitle className="font-heading text-xl">Request leave</DialogTitle>
            <DialogDescription>Weekly offs and holidays inside your dates don&apos;t use up your balance.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="mt-2 space-y-4">
            {submitError && (
              <div className="rounded-[7px] border border-[#D9BFB2] bg-absent-soft px-3 py-2 text-sm text-absent">{submitError}</div>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label>
                <span className={labelCls}>Leave type</span>
                <select required className={fieldCls} value={form.leave_type_id} onChange={(e) => setForm({ ...form, leave_type_id: e.target.value })}>
                  <option value="">Select type</option>
                  {balances.map((b) => (
                    <option key={b.leave_type.id} value={b.leave_type.id}>{b.leave_type.name}</option>
                  ))}
                </select>
              </label>
              <label>
                <span className={labelCls}>Duration</span>
                <select className={fieldCls} value={form.leave_duration} onChange={(e) => setForm({ ...form, leave_duration: e.target.value })}>
                  <option value="full">Full day</option>
                  <option value="am">Half day (morning)</option>
                  <option value="pm">Half day (afternoon)</option>
                </select>
              </label>
              <label>
                <span className={labelCls}>From</span>
                <input required type="date" className={cn(fieldCls, 'font-mono')} value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} />
              </label>
              <label>
                <span className={labelCls}>To</span>
                <input type="date" min={form.start_date || undefined} className={cn(fieldCls, 'font-mono')} value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} />
              </label>
            </div>
            {selectedBalance && (
              <div
                className={cn(
                  'flex items-center justify-between rounded-[7px] border px-3 py-2 text-[0.8125rem]',
                  requestedDays > selectedBalance.available_days ? 'border-[#D9BFB2] bg-absent-soft text-absent' : 'border-line bg-paper/50 text-muted',
                )}
              >
                <span>{requestedDays ? `Up to ${requestedDays} day${requestedDays === 1 ? '' : 's'}` : 'Pick your dates'}</span>
                <span className="font-mono">{selectedBalance.available_days} days left</span>
              </div>
            )}
            <label className="block">
              <span className={labelCls}>Reason</span>
              <textarea
                rows={3}
                className="w-full rounded-[7px] border border-line bg-card px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-ochre/30"
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                placeholder="Optional, helps your admin decide"
              />
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" className="rounded-[7px]" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" className="rounded-[7px] bg-ink text-card hover:bg-ink/90" disabled={submitting || !form.leave_type_id || !form.start_date}>
                {submitting && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                Send request
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
