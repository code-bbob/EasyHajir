'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { getDaysInMonth, getFirstDayOfMonth } from 'bs-ad-calendar-react';
import { apiClient } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { adToBS, bsToAD, formatBSDate } from '@/lib/date-utils';
import {
  getDateFormatPreference,
  setDateFormatPreference,
  type DateFormat,
} from '@/hooks/use-date-format';
import { cn } from '@/lib/utils';

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const AD_MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const BS_MONTH_NAMES = [
  'Baisakh', 'Jestha', 'Asar', 'Shrawan', 'Bhadra', 'Aswin',
  'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra',
];

type WorkingDaysData = {
  enterprise_working_days: number[];
  branches: { id: number; name: string; working_days: number[] }[];
  departments: { id: number; name: string; working_days: number[] }[];
};

type HolidayItem = {
  id: number;
  name: string;
  date: string;
  date_bs?: string;
  holiday_type?: string;
  repeats_yearly?: boolean;
};

type DayCell =
  | null
  | { day: number; holiday?: HolidayItem; isWorking: boolean };

const pad = (n: number) => String(n).padStart(2, '0');
const dateKey = (year: number, month: number, day: number) => `${year}-${pad(month + 1)}-${pad(day)}`;

// Backend stores weekdays with Python's convention (Mon=0 ... Sun=6),
// while JS getDay() uses Sun=0 ... Sat=6. Convert between the two.
const jsToPy = (day: number) => (day + 6) % 7;

const scopeId = (kind: 'branch' | 'dept', id: number) => `${kind}-${id}`;

function adDateToBS(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const bs = adToBS(new Date(y, m - 1, d));
  return formatBSDate(bs.year, bs.month, bs.day);
}

export function HolidayManager() {
  const [workingDays, setWorkingDays] = useState<WorkingDaysData | null>(null);
  const [holidays, setHolidays] = useState<HolidayItem[]>([]);
  const [scope, setScope] = useState<string>(''); // '' = company-wide, 'branch-N', 'dept-N'
  const [dateFormat, setDateFormat] = useState<DateFormat>(() => getDateFormatPreference());
  const [view, setView] = useState<{ year: number; month: number }>(() => {
    const now = new Date();
    if (getDateFormatPreference() === 'bs') {
      const bs = adToBS(now);
      return { year: bs.year, month: bs.month - 1 };
    }
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [draftDays, setDraftDays] = useState<number[]>([]);
  const [dirty, setDirty] = useState(false);
  const [savingDays, setSavingDays] = useState(false);
  const [daysMessage, setDaysMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [addDate, setAddDate] = useState<string | null>(null);
  const [formName, setFormName] = useState('');
  const [formRepeats, setFormRepeats] = useState(false);
  const [saving, setSaving] = useState(false);
  const [payNotice, setPayNotice] = useState<string | null>(null);

  /** Summarise the server's automatic update of already-posted pay. */
  const notePayResync = (resync?: { daily_updated?: number; months_reposted?: number; error?: string } | null) => {
    if (!resync) return setPayNotice(null);
    if (resync.error) {
      setPayNotice(null);
      return setError(resync.error);
    }
    const parts = [];
    if (resync.months_reposted) parts.push(`${resync.months_reposted} posted monthly salar${resync.months_reposted === 1 ? 'y' : 'ies'}`);
    if (resync.daily_updated) parts.push(`${resync.daily_updated} daily pay entr${resync.daily_updated === 1 ? 'y' : 'ies'}`);
    setPayNotice(parts.length ? `Updated ${parts.join(' and ')} to match the new calendar.` : null);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [wd, holidaysRes] = await Promise.all([
        apiClient.enterprise.workingDays.get(),
        apiClient.enterprise.holidays.list(),
      ]);
      setWorkingDays(wd);
      setHolidays(holidaysRes?.holidays || []);
      setDraftDays(wd.enterprise_working_days);
      setDirty(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load calendar data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeWorkingDays = useMemo(() => {
    if (!workingDays) return [];
    if (scope.startsWith('branch-')) {
      return workingDays.branches.find((b) => b.id === Number(scope.slice(7)))?.working_days || [];
    }
    if (scope.startsWith('dept-')) {
      return workingDays.departments.find((d) => d.id === Number(scope.slice(5)))?.working_days || [];
    }
    return workingDays.enterprise_working_days;
  }, [workingDays, scope]);

  const scopeLabel = useMemo(() => {
    if (!workingDays) return 'Company-wide';
    if (scope.startsWith('branch-')) {
      return workingDays.branches.find((b) => b.id === Number(scope.slice(7)))?.name || 'Branch';
    }
    if (scope.startsWith('dept-')) {
      return workingDays.departments.find((d) => d.id === Number(scope.slice(5)))?.name || 'Department';
    }
    return 'Company-wide';
  }, [scope, workingDays]);

  const handleScopeChange = (value: string) => {
    if (!workingDays) return;
    setScope(value);
    let nextDays: number[];
    if (value.startsWith('branch-')) {
      nextDays = workingDays.branches.find((b) => b.id === Number(value.slice(7)))?.working_days || [];
    } else if (value.startsWith('dept-')) {
      nextDays = workingDays.departments.find((d) => d.id === Number(value.slice(5)))?.working_days || [];
    } else {
      nextDays = workingDays.enterprise_working_days;
    }
    setDraftDays(nextDays);
    setDirty(false);
    setDaysMessage(null);
  };

  const holidaysByDate = useMemo(() => {
    const map = new Map<string, HolidayItem>();
    for (const h of holidays) map.set(h.date, h);
    return map;
  }, [holidays]);

  const holidaysByBSDate = useMemo(() => {
    const map = new Map<string, HolidayItem>();
    for (const h of holidays) map.set(h.date_bs || adDateToBS(h.date), h);
    return map;
  }, [holidays]);

  const toggleWeekday = (weekday: number) => {
    if (!workingDays) return;
    const py = jsToPy(weekday);
    const next = new Set(draftDays);
    if (next.has(py)) {
      next.delete(py);
    } else {
      next.add(py);
    }
    setDraftDays([...next].sort((a, b) => a - b));
    setDirty(true);
    setDaysMessage(null);
  };

  const saveWorkingDays = async () => {
    if (!workingDays) return;
    setSavingDays(true);
    setDaysMessage(null);
    try {
      if (scope.startsWith('branch-')) {
        await apiClient.enterprise.workingDays.update({
          working_days: draftDays,
          branch_id: Number(scope.slice(7)),
        });
      } else if (scope.startsWith('dept-')) {
        await apiClient.enterprise.workingDays.update({
          working_days: draftDays,
          department_id: Number(scope.slice(5)),
        });
      } else {
        await apiClient.enterprise.workingDays.update({ working_days: draftDays });
      }

      const scopeIdNum = Number(scope.split('-')[1]);
      setWorkingDays((prev) => {
        if (!prev) return prev;
        if (scope.startsWith('branch-')) {
          return {
            ...prev,
            branches: prev.branches.map((b) => (b.id === scopeIdNum ? { ...b, working_days: draftDays } : b)),
          };
        }
        if (scope.startsWith('dept-')) {
          return {
            ...prev,
            departments: prev.departments.map((d) => (d.id === scopeIdNum ? { ...d, working_days: draftDays } : d)),
          };
        }
        return { ...prev, enterprise_working_days: draftDays };
      });
      setDirty(false);
      setDaysMessage({ type: 'success', text: `Working days saved for ${scopeLabel}` });
      window.setTimeout(() => setDaysMessage(null), 3000);
    } catch (err) {
      setDaysMessage({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save working days' });
    } finally {
      setSavingDays(false);
    }
  };

  const resetWorkingDays = () => {
    setDraftDays(activeWorkingDays);
    setDirty(false);
    setDaysMessage(null);
  };

  const addHoliday = async () => {
    if (!addDate || !formName.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiClient.enterprise.holidays.create({
        name: formName.trim(),
        date: addDate,
        holiday_type: 'public',
        repeats_yearly: formRepeats,
      });
      setHolidays((prev) => [...prev, res.holiday]);
      notePayResync(res.payroll_resync);
      setAddDate(null);
      setFormName('');
      setFormRepeats(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add holiday');
    } finally {
      setSaving(false);
    }
  };

  const deleteHoliday = async (id: number) => {
    try {
      const res = await apiClient.enterprise.holidays.delete(id);
      notePayResync(res?.payroll_resync);
      setHolidays((prev) => prev.filter((h) => h.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete holiday');
    }
  };

  const handleFormatChange = (next: DateFormat) => {
    if (next === dateFormat) return;
    if (next === 'bs') {
      const bs = adToBS(new Date(view.year, view.month, 1));
      setView({ year: bs.year, month: bs.month - 1 });
    } else {
      const ad = bsToAD(view.year, view.month + 1, 1);
      setView({ year: ad.getFullYear(), month: ad.getMonth() });
    }
    setDateFormat(next);
    setDateFormatPreference(next);
  };

  const daysInMonth = dateFormat === 'bs'
    ? getDaysInMonth('BS', view.year, view.month)
    : new Date(view.year, view.month + 1, 0).getDate();
  const firstWeekday = dateFormat === 'bs'
    ? getFirstDayOfMonth('BS', view.year, view.month)
    : new Date(view.year, view.month, 1).getDay();

  const cells = useMemo(() => {
    const list: DayCell[] = [];
    for (let i = 0; i < firstWeekday; i++) list.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      let holiday: HolidayItem | undefined;
      let weekday: number;
      if (dateFormat === 'bs') {
        holiday = holidaysByBSDate.get(formatBSDate(view.year, view.month + 1, d));
        weekday = bsToAD(view.year, view.month + 1, d).getDay();
      } else {
        holiday = holidaysByDate.get(dateKey(view.year, view.month, d));
        weekday = new Date(view.year, view.month, d).getDay();
      }
      list.push({ day: d, holiday, isWorking: activeWorkingDays.includes(jsToPy(weekday)) });
    }
    return list;
  }, [activeWorkingDays, dateFormat, daysInMonth, firstWeekday, holidaysByBSDate, holidaysByDate, view]);

  const monthLabel = dateFormat === 'bs'
    ? `${BS_MONTH_NAMES[view.month]} ${view.year}`
    : `${AD_MONTH_NAMES[view.month]} ${view.year}`;

  const goPrev = () =>
    setView((v) => (v.month === 0 ? { year: v.year - 1, month: 11 } : { ...v, month: v.month - 1 }));
  const goNext = () =>
    setView((v) => (v.month === 11 ? { year: v.year + 1, month: 0 } : { ...v, month: v.month + 1 }));
  const goToday = () => {
    const now = new Date();
    if (dateFormat === 'bs') {
      const bs = adToBS(now);
      setView({ year: bs.year, month: bs.month - 1 });
    } else {
      setView({ year: now.getFullYear(), month: now.getMonth() });
    }
  };

  const formatToggle = (
    <div className="inline-flex w-fit rounded-full border border-border/60 bg-muted/30 p-1 shadow-sm">
      <Button
        type="button"
        size="sm"
        variant={dateFormat === 'ad' ? 'default' : 'ghost'}
        onClick={() => handleFormatChange('ad')}
        className={cn('h-8 rounded-full px-3 text-xs font-medium', dateFormat !== 'ad' && 'text-muted-foreground')}
      >
        AD
      </Button>
      <Button
        type="button"
        size="sm"
        variant={dateFormat === 'bs' ? 'default' : 'ghost'}
        onClick={() => handleFormatChange('bs')}
        className={cn('h-8 rounded-full px-3 text-xs font-medium', dateFormat !== 'bs' && 'text-muted-foreground')}
      >
        BS
      </Button>
    </div>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Working Days &amp; Holidays</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        {error && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}
        {payNotice && (
          <div className="flex items-start justify-between gap-3 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            <span>{payNotice}</span>
            <button type="button" className="text-emerald-700 hover:underline" onClick={() => setPayNotice(null)}>
              Dismiss
            </button>
          </div>
        )}

        <section className="overflow-hidden rounded-xl border border-border/70 bg-background">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 bg-muted/20 px-5 py-4">
            <div>
              <h3 className="text-sm font-semibold">Working days</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {scopeLabel} · {activeWorkingDays.length} of 7 days
              </p>
            </div>
            <div className="flex items-center gap-2">
              {dirty && (
                <span className="hidden items-center gap-1.5 text-xs text-amber-600 sm:inline-flex">
                  <span className="inline-block size-1.5 rounded-full bg-amber-400" />
                  Unsaved changes
                </span>
              )}
              {daysMessage && (
                <span
                  className={cn(
                    'text-xs',
                    daysMessage.type === 'success' ? 'text-green-600' : 'text-destructive'
                  )}
                >
                  {daysMessage.text}
                </span>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={resetWorkingDays}
                disabled={!dirty || savingDays}
              >
                Reset
              </Button>
              <Button
                size="sm"
                onClick={() => void saveWorkingDays()}
                disabled={!workingDays || loading || savingDays || !dirty}
              >
                {savingDays ? 'Saving...' : 'Save Working Days'}
              </Button>
            </div>
          </div>

          <div className="space-y-5 px-5 py-5">
            <div className="space-y-1.5">
              <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Apply to
              </label>
              <select
                value={scope}
                onChange={(e) => handleScopeChange(e.target.value)}
                className="h-9 w-full max-w-sm rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">Company-wide (all branches &amp; departments)</option>
                <optgroup label="Branches">
                  {(workingDays?.branches || []).map((b) => (
                    <option key={b.id} value={scopeId('branch', b.id)}>{b.name}</option>
                  ))}
                </optgroup>
                <optgroup label="Departments">
                  {(workingDays?.departments || []).map((d) => (
                    <option key={d.id} value={scopeId('dept', d.id)}>{d.name}</option>
                  ))}
                </optgroup>
              </select>
              <p className="text-xs text-muted-foreground">
                Changes are staged below until you hit Save.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {WEEKDAY_NAMES.map((name, idx) => {
                const active = draftDays.includes(jsToPy(idx));
                return (
                  <button
                    key={name}
                    type="button"
                    onClick={() => toggleWeekday(idx)}
                    disabled={!workingDays || loading || savingDays}
                    className={cn(
                      'h-10 min-w-12 rounded-full border px-3.5 text-sm font-semibold transition-colors',
                      active
                        ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                        : 'border-dashed border-border bg-muted/40 text-muted-foreground line-through hover:bg-muted'
                    )}
                    title={active ? `${name} is a working day` : `${name} is a weekly off`}
                  >
                    {name}
                  </button>
                );
              })}
            </div>

            <p className="text-xs text-muted-foreground">
              Off-days and holidays are paid at the overtime rate when an hourly employee works.
            </p>
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-border/70 bg-background">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 bg-muted/20 px-5 py-4">
            <div>
              <h3 className="text-sm font-semibold">Holidays</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">Click a day to add a holiday, click a holiday to remove it.</p>
            </div>
            {formatToggle}
          </div>

          <div className="px-5 py-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <button type="button" onClick={goPrev} className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted/50" aria-label="Previous month">
                  <ChevronLeft className="size-4" />
                </button>
                <button
                  type="button"
                  onClick={goToday}
                  className="min-w-[130px] text-center text-sm font-semibold hover:text-primary"
                  title="Jump to current month"
                >
                  {monthLabel}
                  <span className="ml-1 text-[0.6rem] font-normal uppercase text-muted-foreground">
                    {dateFormat === 'bs' ? 'BS' : 'AD'}
                  </span>
                </button>
                <button type="button" onClick={goNext} className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted/50" aria-label="Next month">
                  <ChevronRight className="size-4" />
                </button>
              </div>
              {dateFormat === 'bs' && (
                <span className="text-xs text-muted-foreground">BS year {view.year}</span>
              )}
            </div>

            <div className="grid grid-cols-7 gap-1.5">
              {WEEKDAY_NAMES.map((name) => (
                <div key={name} className="py-1 text-center text-xs font-medium text-muted-foreground">{name}</div>
              ))}
              {cells.map((cell, index) => {
                if (cell === null) return <div key={`empty-${index}`} className="min-h-16" />;
                const { day, holiday, isWorking } = cell;

                const cellClass = holiday
                  ? 'border-rose-300/60 bg-rose-50 text-rose-800 hover:bg-rose-100 dark:bg-rose-500/15 dark:text-rose-300 '
                  : isWorking
                  ? 'border-border/60 bg-background hover:bg-muted/50 '
                  : 'border-border/60 bg-muted/30 text-muted-foreground hover:bg-muted/60 ';

                return (
                  <button
                    key={dateFormat === 'bs' ? `bs-${index}` : dateKey(view.year, view.month, day)}
                    type="button"
                    onClick={() => {
                      if (holiday) {
                        if (confirm(`Delete holiday "${holiday.name}"?`)) void deleteHoliday(holiday.id);
                      } else {
                        setAddDate(
                          dateFormat === 'bs'
                            ? formatBSDate(view.year, view.month + 1, day)
                            : dateKey(view.year, view.month, day)
                        );
                      }
                    }}
                    className={`flex min-h-16 flex-col items-start justify-between rounded-md border p-1.5 text-left text-sm ${cellClass}`}
                    title={
                      holiday
                        ? `${holiday.name} (${dateFormat === 'bs' ? holiday.date_bs || adDateToBS(holiday.date) : holiday.date}) — click to delete`
                        : isWorking
                        ? 'Click to add holiday'
                        : 'Weekly off — click to add holiday'
                    }
                  >
                    <span className="text-xs">{day}</span>
                    {holiday ? (
                      <span className="line-clamp-2 text-[0.6rem] font-semibold leading-tight">
                        {holiday.name}
                        {holiday.repeats_yearly ? ' *' : ''}
                      </span>
                    ) : (
                      !isWorking && <span className="text-[0.6rem] text-muted-foreground">off</span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-border/60 pt-3 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block size-3 rounded border border-rose-300/60 bg-rose-50 dark:bg-rose-500/15" />
                Holiday
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block size-3 rounded border border-border bg-muted/30" />
                Weekly off
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block size-3 rounded border border-border bg-background" />
                Working day
              </span>
            </div>
          </div>
        </section>

        {addDate && (
          <div className="space-y-3 rounded-xl border border-border/70 px-5 py-4">
            <div className="text-sm font-medium">
              Add holiday on <span className="text-primary">{addDate}</span>{' '}
              <span className="text-xs font-normal uppercase text-muted-foreground">{dateFormat}</span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Input
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="Holiday name (e.g. Dashain)"
                className="max-w-xs"
              />
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={formRepeats}
                  onChange={(e) => setFormRepeats(e.target.checked)}
                  className="size-4"
                />
                Repeats yearly
              </label>
              <Button size="sm" onClick={() => void addHoliday()} disabled={saving || !formName.trim()}>
                <Plus className="mr-1 size-4" /> Add
              </Button>
              <Button size="sm" variant="outline" onClick={() => setAddDate(null)}>Cancel</Button>
            </div>
          </div>
        )}

        <div className="space-y-3">
          <div className="text-sm font-medium">All holidays</div>
          {holidays.length === 0 ? (
            <div className="rounded-lg border border-dashed px-4 py-4 text-sm text-muted-foreground">
              No holidays added yet.
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {holidays
                .slice()
                .sort((a, b) => b.date.localeCompare(a.date))
                .map((h) => {
                  const primary = dateFormat === 'bs' ? h.date_bs || adDateToBS(h.date) : h.date;
                  const secondary = dateFormat === 'bs' ? h.date : h.date_bs || adDateToBS(h.date);
                  return (
                    <span
                      key={h.id}
                      className="inline-flex items-center gap-2 rounded-full border border-rose-300/50 bg-rose-50 px-3 py-1 text-xs font-medium text-rose-800 dark:bg-rose-500/15 dark:text-rose-300"
                    >
                      {h.name} — {primary}
                      {secondary !== primary ? ` (${dateFormat === 'bs' ? 'AD' : 'BS'} ${secondary})` : ''}
                      {h.repeats_yearly ? ' · yearly' : ''}
                      <button
                        type="button"
                        onClick={() => void deleteHoliday(h.id)}
                        className="text-muted-foreground hover:text-destructive"
                        aria-label={`Delete ${h.name}`}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </span>
                  );
                })}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
