'use client';

import { useMemo, useState } from 'react';
import { apiClient, type AttendanceRow } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { parseDateString, bsToAD, formatADDate } from '@/lib/date-utils';

interface PostAttendanceEventDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  rows: AttendanceRow[];
  attendanceDate: string;
  dateFormat: 'ad' | 'bs';
}

const EVENT_TYPE_OPTIONS = [
  { value: 0, label: 'Check-In' },
  { value: 1, label: 'Check-Out' },
  { value: 2, label: 'Break-Out' },
  { value: 3, label: 'Break-In' },
  { value: 4, label: 'OT-In' },
  { value: 5, label: 'OT-Out' },
];

const toLocalDateTimeValue = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${minutes}`;
};

/**
 * Default the event datetime to the currently viewed attendance day, keeping
 * the current clock time so backfilling a missed punch on a previous day works.
 */
const defaultEventTime = (attendanceDate: string, dateFormat: 'ad' | 'bs') => {
  let adDate: string | null = null;
  if (dateFormat === 'bs') {
    const parts = parseDateString(attendanceDate);
    if (parts) {
      const ad = bsToAD(parts.year, parts.month, parts.day);
      adDate = formatADDate(ad, 'YYYY-MM-DD');
    }
  } else {
    adDate = attendanceDate;
  }

  const base = adDate ? new Date(`${adDate}T00:00:00`) : new Date();
  const now = new Date();
  base.setHours(now.getHours(), now.getMinutes(), 0, 0);
  return toLocalDateTimeValue(base);
};

export function PostAttendanceEventDialog({
  isOpen,
  onClose,
  onSuccess,
  rows,
  attendanceDate,
  dateFormat,
}: PostAttendanceEventDialogProps) {
  const [employeeId, setEmployeeId] = useState<string>('');
  const [eventType, setEventType] = useState<string>('0');
  const [eventTime, setEventTime] = useState<string>(() => defaultEventTime(attendanceDate, dateFormat));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const employeeOptions = useMemo(() => {
    const seen = new Set<number>();
    const list: AttendanceRow['employee'][] = [];
    for (const row of rows) {
      if (row.employee && row.employee.id && !seen.has(row.employee.id)) {
        seen.add(row.employee.id);
        list.push(row.employee);
      }
    }
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [rows]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const employeeIdNum = Number(employeeId);
      if (!employeeIdNum) {
        throw new Error('Please select an employee');
      }
      if (!eventTime) {
        throw new Error('Event time is required');
      }
      const payload = {
        employee_id: employeeIdNum,
        event_type: Number(eventType),
        event_time: new Date(eventTime).toISOString(),
      };
      await apiClient.attendance.postManualEvent(payload);
      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to post event');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-lg overflow-y-auto max-h-[90vh]">
        <DialogHeader>
          <DialogTitle>Post Attendance Event</DialogTitle>
          <DialogDescription>
            Manually record a missed check-in, check-out, or break for an employee.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <div className="my-4 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 py-2">
          <div>
            <label className="text-sm font-medium">Employee</label>
            <select
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              className="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              required
            >
              <option value="">Select employee</option>
              {employeeOptions.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name} ({emp.employee_code || emp.id})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-sm font-medium">Event Type</label>
            <select
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
              className="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              required
            >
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
              onChange={(e) => setEventTime(e.target.value)}
              required
            />
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={loading}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? 'Posting...' : 'Post Event'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
