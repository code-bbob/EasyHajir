'use client';

import { useEffect, useMemo, useState } from 'react';
import { apiClient, type ManualPunchResponse } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { parseDateString, bsToAD, adToBS, formatADDate, formatBSDate } from '@/lib/date-utils';
import { cn } from '@/lib/utils';
import { ManualPunchLog } from '@/components/ManualPunchLog';

interface PostAttendanceEventDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  attendanceDate: string;
  dateFormat: 'ad' | 'bs';
  branchId?: number | null;
  departmentId?: number | null;
}

interface EmployeeOption {
  id: number;
  name: string;
  employee_code?: string;
  department?: { name?: string } | null;
  arrival_time?: string | null;
  departure_time?: string | null;
}

const EVENT_TYPE_OPTIONS = [
  { value: 0, label: 'Check-In' },
  { value: 1, label: 'Check-Out' },
  { value: 2, label: 'Break-Out' },
  { value: 3, label: 'Break-In' },
  { value: 4, label: 'OT-In' },
  { value: 5, label: 'OT-Out' },
];

const SELECT_CLASS =
  'h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50';

const pad = (n: number) => String(n).padStart(2, '0');

const toLocalDateTimeValue = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;

/** Convert the page's viewed date (AD or BS) to an AD YYYY-MM-DD string. */
export const toADDate = (attendanceDate: string, dateFormat: 'ad' | 'bs'): string => {
  if (dateFormat === 'bs') {
    const parts = parseDateString(attendanceDate);
    if (parts) return formatADDate(bsToAD(parts.year, parts.month, parts.day), 'YYYY-MM-DD');
    return formatADDate(new Date(), 'YYYY-MM-DD');
  }
  return attendanceDate || formatADDate(new Date(), 'YYYY-MM-DD');
};

const bsLabel = (adDate: string) => {
  try {
    const bs = adToBS(new Date(`${adDate}T00:00:00`));
    return formatBSDate(bs.year, bs.month, bs.day, 'YYYY-MM-DD');
  } catch {
    return null;
  }
};

const shortTime = (value?: string | null) => (value ? value.slice(0, 5) : '—');

export function PostAttendanceEventDialog({
  isOpen,
  onClose,
  onSuccess,
  attendanceDate,
  dateFormat,
  branchId,
  departmentId,
}: PostAttendanceEventDialogProps) {
  const [mode, setMode] = useState<'bulk' | 'single' | 'log'>('bulk');
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [employeesLoading, setEmployeesLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Bulk mode state
  const today = formatADDate(new Date(), 'YYYY-MM-DD');
  const [punchDate, setPunchDate] = useState(() => toADDate(attendanceDate, dateFormat));
  const [useSchedule, setUseSchedule] = useState(false);
  const [checkIn, setCheckIn] = useState('09:00');
  const [checkOut, setCheckOut] = useState('18:00');
  const [includeIn, setIncludeIn] = useState(true);
  const [includeOut, setIncludeOut] = useState(true);
  const [skipExisting, setSkipExisting] = useState(true);
  const [note, setNote] = useState('Biometric device unavailable');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [result, setResult] = useState<ManualPunchResponse | null>(null);
  // Undo state, shared by both entry modes.
  const [undoing, setUndoing] = useState(false);
  const [bulkUndone, setBulkUndone] = useState<number | null>(null);
  const [singleUndone, setSingleUndone] = useState<number | null>(null);
  const [singleDone, setSingleDone] = useState<{ eventId: number; text: string } | null>(null);

  // Single mode state
  const [employeeId, setEmployeeId] = useState('');
  const [eventType, setEventType] = useState('0');
  const [eventTime, setEventTime] = useState(() => {
    const base = new Date(`${toADDate(attendanceDate, dateFormat)}T00:00:00`);
    const now = new Date();
    base.setHours(now.getHours(), now.getMinutes(), 0, 0);
    return toLocalDateTimeValue(base);
  });

  useEffect(() => {
    let cancelled = false;
    apiClient.employees
      .listAllWithFilters(branchId, departmentId)
      .then((res) => {
        if (cancelled) return;
        const list: EmployeeOption[] = Array.isArray(res?.results) ? res.results : [];
        setEmployees([...list].sort((a, b) => a.name.localeCompare(b.name)));
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load employees');
      })
      .finally(() => {
        if (!cancelled) setEmployeesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [branchId, departmentId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        (e.employee_code || '').toLowerCase().includes(q) ||
        (e.department?.name || '').toLowerCase().includes(q),
    );
  }, [employees, search]);

  const allFilteredSelected = filtered.length > 0 && filtered.every((e) => selected.has(e.id));

  const toggleOne = (id: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleAllFiltered = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) filtered.forEach((e) => next.delete(e.id));
      else filtered.forEach((e) => next.add(e.id));
      return next;
    });

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (selected.size === 0) return setError('Select at least one employee');
    if (!includeIn && !includeOut) return setError('Choose check-in, check-out, or both');
    if (!useSchedule) {
      if (includeIn && !checkIn) return setError('Check-in time is required');
      if (includeOut && !checkOut) return setError('Check-out time is required');
      if (includeIn && includeOut && checkOut <= checkIn) return setError('Check-out must be after check-in');
    }
    setLoading(true);
    try {
      const response = await apiClient.attendance.manualPunch({
        employee_ids: Array.from(selected),
        date: punchDate,
        check_in: useSchedule || !includeIn ? null : checkIn,
        check_out: useSchedule || !includeOut ? null : checkOut,
        use_schedule: useSchedule,
        include_check_in: includeIn,
        include_check_out: includeOut,
        skip_existing: skipExisting,
        note,
      });
      setBulkUndone(null);
      setResult(response);
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark attendance');
    } finally {
      setLoading(false);
    }
  };

  const handleSingleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const employeeIdNum = Number(employeeId);
      if (!employeeIdNum) throw new Error('Please select an employee');
      if (!eventTime) throw new Error('Event time is required');
      const response = await apiClient.attendance.postManualEvent({
        employee_id: employeeIdNum,
        event_type: Number(eventType),
        event_time: new Date(eventTime).toISOString(),
      });
      const name = employees.find((emp) => emp.id === employeeIdNum)?.name ?? 'employee';
      const label = EVENT_TYPE_OPTIONS.find((opt) => opt.value === Number(eventType))?.label ?? 'Event';
      const when = new Date(eventTime).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
      setSingleUndone(null);
      setSingleDone({ eventId: response.event.id, text: `${label} recorded for ${name} at ${when}.` });
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to post event');
    } finally {
      setLoading(false);
    }
  };

  /** Reverse what was just entered: the whole bulk batch, or the single event. */
  const undo = async (payload: { batch?: string; event_ids?: number[] }, setUndone: (n: number) => void) => {
    setUndoing(true);
    setError(null);
    try {
      const res = await apiClient.attendance.undoManualPunches(payload);
      setUndone(res.deleted_count);
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to undo');
    } finally {
      setUndoing(false);
    }
  };

  const undoneBanner = (count: number) => (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      Undone: removed {count} punch{count === 1 ? '' : 'es'}. Attendance and pay for those days are back to how they
      were.
    </div>
  );

  const skippedRows = result?.results.filter((r) => r.skipped.length > 0) ?? [];
  const punchDateBs = bsLabel(punchDate);

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-xl overflow-y-auto max-h-[90vh]">
        <DialogHeader>
          <DialogTitle>Manual Punch</DialogTitle>
          <DialogDescription>
            Mark attendance by hand when the biometric device is down or a punch was missed, or review and delete
            punches entered by hand at any time.
          </DialogDescription>
        </DialogHeader>

        <div className="inline-flex w-fit rounded-lg bg-muted p-[3px] text-sm">
          {(['bulk', 'single', 'log'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setMode(m);
                setError(null);
              }}
              className={cn(
                'rounded-md px-3 py-1 transition-colors',
                mode === m ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {m === 'bulk' ? 'Mark attendance' : m === 'single' ? 'Single event' : 'Entered punches'}
            </button>
          ))}
        </div>

        {error && mode !== 'log' && (
          <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-700">{error}</div>
        )}

        {mode === 'log' && (
          <ManualPunchLog
            initialDate={toADDate(attendanceDate, dateFormat)}
            dateFormat={dateFormat}
            onChanged={onSuccess}
          />
        )}

        {mode === 'bulk' && result && bulkUndone !== null && (
          <div className="space-y-3 py-2">
            {undoneBanner(bulkUndone)}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  // Keep the selection and times so the admin can fix and re-submit.
                  setResult(null);
                  setBulkUndone(null);
                }}
              >
                Edit and try again
              </Button>
              <Button type="button" onClick={onClose}>
                Done
              </Button>
            </div>
          </div>
        )}

        {mode === 'bulk' && result && bulkUndone === null && (
          <div className="space-y-3 py-2">
            <div className="rounded-lg border border-green-300 bg-green-50 p-3 text-sm text-green-800">
              {result.message}
              {result.skipped_count > 0 && ` · ${result.skipped_count} skipped`}
            </div>
            {skippedRows.length > 0 && (
              <div className="max-h-48 overflow-y-auto rounded-lg border text-sm">
                {skippedRows.map((r) => (
                  <div key={r.employee_id} className="flex justify-between gap-3 border-b px-3 py-1.5 last:border-b-0">
                    <span>{r.name}</span>
                    <span className="text-muted-foreground">
                      {r.skipped
                        .map((s) => `${s.event === 'check_in' ? 'In' : 'Out'}: ${s.reason}`)
                        .join(', ')}
                    </span>
                  </div>
                ))}
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Not permanent: you can delete any manual punch later from &ldquo;Manual punches on this day&rdquo; under
              the attendance table, or the Entered punches tab here.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              {result.batch && result.created_count > 0 && (
                <Button
                  type="button"
                  variant="destructive"
                  className="mr-auto"
                  disabled={undoing}
                  onClick={() => undo({ batch: result.batch! }, setBulkUndone)}
                >
                  {undoing ? 'Undoing…' : `Undo these ${result.created_count} punch${result.created_count === 1 ? '' : 'es'}`}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setResult(null);
                  setSelected(new Set());
                }}
              >
                Mark more
              </Button>
              <Button type="button" onClick={onClose}>
                Done
              </Button>
            </div>
          </div>
        )}

        {mode === 'bulk' && !result && (
          <form onSubmit={handleBulkSubmit} className="space-y-4 py-2">
            <div>
              <label className="text-sm font-medium">Date</label>
              <Input
                type="date"
                value={punchDate}
                max={today}
                onChange={(e) => setPunchDate(e.target.value)}
                required
              />
              {punchDateBs && <p className="mt-1 text-xs text-muted-foreground">BS {punchDateBs}</p>}
            </div>

            <div className="space-y-2">
              <span className="text-sm font-medium">Times</span>
              <div className="flex flex-wrap gap-4 text-sm">
                <label className="flex items-center gap-2">
                  <input type="radio" checked={!useSchedule} onChange={() => setUseSchedule(false)} />
                  Same for everyone
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" checked={useSchedule} onChange={() => setUseSchedule(true)} />
                  Each employee&apos;s scheduled hours
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={includeIn} onChange={(e) => setIncludeIn(e.target.checked)} />
                    Check-in
                  </label>
                  {!useSchedule && (
                    <Input
                      type="time"
                      value={checkIn}
                      onChange={(e) => setCheckIn(e.target.value)}
                      disabled={!includeIn}
                      className="mt-1"
                    />
                  )}
                </div>
                <div>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={includeOut} onChange={(e) => setIncludeOut(e.target.checked)} />
                    Check-out
                  </label>
                  {!useSchedule && (
                    <Input
                      type="time"
                      value={checkOut}
                      onChange={(e) => setCheckOut(e.target.value)}
                      disabled={!includeOut}
                      className="mt-1"
                    />
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">
                  Employees <span className="text-muted-foreground">({selected.size} selected)</span>
                </span>
                <button
                  type="button"
                  onClick={toggleAllFiltered}
                  disabled={filtered.length === 0}
                  className="text-sm text-primary hover:underline disabled:opacity-50"
                >
                  {allFilteredSelected ? 'Clear' : 'Select'} {search ? 'matching' : 'all'}
                </button>
              </div>
              <Input placeholder="Search name, code or department" value={search} onChange={(e) => setSearch(e.target.value)} />
              <div className="max-h-60 overflow-y-auto rounded-lg border">
                {employeesLoading ? (
                  <p className="p-3 text-sm text-muted-foreground">Loading employees…</p>
                ) : filtered.length === 0 ? (
                  <p className="p-3 text-sm text-muted-foreground">No employees found.</p>
                ) : (
                  filtered.map((emp) => (
                    <label
                      key={emp.id}
                      className="flex cursor-pointer items-center gap-3 border-b px-3 py-2 text-sm last:border-b-0 hover:bg-muted/50"
                    >
                      <input type="checkbox" checked={selected.has(emp.id)} onChange={() => toggleOne(emp.id)} />
                      <span className="flex-1 truncate">
                        {emp.name}
                        <span className="ml-1 text-muted-foreground">
                          {emp.employee_code ? `· ${emp.employee_code}` : ''}
                          {emp.department?.name ? ` · ${emp.department.name}` : ''}
                        </span>
                      </span>
                      {useSchedule && (
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {shortTime(emp.arrival_time)}–{shortTime(emp.departure_time)}
                        </span>
                      )}
                    </label>
                  ))
                )}
              </div>
              {(branchId || departmentId) && (
                <p className="text-xs text-muted-foreground">Showing employees in the current branch/department filter.</p>
              )}
            </div>

            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={skipExisting}
                onChange={(e) => setSkipExisting(e.target.checked)}
              />
              <span>
                Skip employees who already have a check-in / check-out that day
                <span className="block text-xs text-muted-foreground">
                  Keeps any punches the device did record from being duplicated.
                </span>
              </span>
            </label>

            <div>
              <label className="text-sm font-medium">Reason</label>
              <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Optional" />
            </div>

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={onClose} disabled={loading}>
                Cancel
              </Button>
              <Button type="submit" disabled={loading || selected.size === 0}>
                {loading
                  ? 'Saving...'
                  : selected.size
                    ? `Mark ${selected.size} employee${selected.size === 1 ? '' : 's'}`
                    : 'Mark attendance'}
              </Button>
            </div>
          </form>
        )}

        {mode === 'single' && singleDone && (
          <div className="space-y-3 py-2">
            {singleUndone !== null ? (
              undoneBanner(singleUndone)
            ) : (
              <div className="rounded-lg border border-green-300 bg-green-50 p-3 text-sm text-green-800">
                {singleDone.text}
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Not permanent: you can delete any manual punch later from &ldquo;Manual punches on this day&rdquo; under
              the attendance table, or the Entered punches tab here.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              {singleUndone === null && (
                <Button
                  type="button"
                  variant="destructive"
                  className="mr-auto"
                  disabled={undoing}
                  onClick={() => undo({ event_ids: [singleDone.eventId] }, setSingleUndone)}
                >
                  {undoing ? 'Undoing…' : 'Undo'}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setSingleDone(null);
                  setSingleUndone(null);
                }}
              >
                {singleUndone !== null ? 'Edit and try again' : 'Post another'}
              </Button>
              <Button type="button" onClick={onClose}>
                Done
              </Button>
            </div>
          </div>
        )}

        {mode === 'single' && !singleDone && (
          <form onSubmit={handleSingleSubmit} className="space-y-4 py-2">
            <div>
              <label className="text-sm font-medium">Employee</label>
              <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} className={SELECT_CLASS} required>
                <option value="">{employeesLoading ? 'Loading…' : 'Select employee'}</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} ({emp.employee_code || emp.id})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-sm font-medium">Event Type</label>
              <select value={eventType} onChange={(e) => setEventType(e.target.value)} className={SELECT_CLASS} required>
                {EVENT_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-sm font-medium">Event Date &amp; Time</label>
              <Input
                type="datetime-local"
                value={eventTime}
                max={`${today}T23:59`}
                onChange={(e) => setEventTime(e.target.value)}
                required
              />
            </div>

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={onClose} disabled={loading}>
                Cancel
              </Button>
              <Button type="submit" disabled={loading}>
                {loading ? 'Posting...' : 'Post Event'}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
