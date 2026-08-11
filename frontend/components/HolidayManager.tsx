'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

type WorkingDaysData = {
  enterprise_working_days: number[];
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

const pad = (n: number) => String(n).padStart(2, '0');
const dateKey = (year: number, month: number, day: number) => `${year}-${pad(month + 1)}-${pad(day)}`;

// Backend stores weekdays with Python's convention (Mon=0 ... Sun=6),
// while JS getDay() uses Sun=0 ... Sat=6. Convert between the two.
const jsToPy = (day: number) => (day + 6) % 7;
const pyToJs = (day: number) => (day + 1) % 7;

export function HolidayManager() {
  const [workingDays, setWorkingDays] = useState<WorkingDaysData | null>(null);
  const [holidays, setHolidays] = useState<HolidayItem[]>([]);
  const [scope, setScope] = useState<number | 'enterprise'>('enterprise');
  const [view, setView] = useState<{ year: number; month: number }>(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addDate, setAddDate] = useState<string | null>(null);
  const [formName, setFormName] = useState('');
  const [formRepeats, setFormRepeats] = useState(false);
  const [saving, setSaving] = useState(false);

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
    if (scope === 'enterprise') return workingDays.enterprise_working_days;
    return workingDays.departments.find((d) => d.id === scope)?.working_days || [];
  }, [workingDays, scope]);

  const holidaysByDate = useMemo(() => {
    const map = new Map<string, HolidayItem>();
    for (const h of holidays) map.set(h.date, h);
    return map;
  }, [holidays]);

  const toggleWeekday = async (weekday: number) => {
    if (!workingDays) return;
    const pyWeekday = jsToPy(weekday);
    const next = new Set(activeWorkingDays);
    if (next.has(pyWeekday)) {
      next.delete(pyWeekday);
    } else {
      next.add(pyWeekday);
    }
    const nextDays = [...next].sort((a, b) => a - b);

    try {
      await apiClient.enterprise.workingDays.update({
        working_days: nextDays,
        department_id: scope === 'enterprise' ? null : scope,
      });
      setWorkingDays((prev) => {
        if (!prev) return prev;
        if (scope === 'enterprise') {
          return { ...prev, enterprise_working_days: nextDays };
        }
        return {
          ...prev,
          departments: prev.departments.map((d) =>
            d.id === scope ? { ...d, working_days: nextDays } : d
          ),
        };
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update working days');
    }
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
      await apiClient.enterprise.holidays.delete(id);
      setHolidays((prev) => prev.filter((h) => h.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete holiday');
    }
  };

  const daysInMonth = new Date(view.year, view.month + 1, 0).getDate();
  const firstWeekday = new Date(view.year, view.month, 1).getDay();
  const cells = useMemo(() => {
    return [
      ...Array.from({ length: firstWeekday }, () => null as number | null),
      ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
    ];
  }, [firstWeekday, daysInMonth]);

  const goPrev = () =>
    setView((v) => (v.month === 0 ? { year: v.year - 1, month: 11 } : { ...v, month: v.month - 1 }));
  const goNext = () =>
    setView((v) => (v.month === 11 ? { year: v.year + 1, month: 0 } : { ...v, month: v.month + 1 }));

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

        <div className="space-y-3">
          <label className="text-sm font-medium">Apply to</label>
          <select
            value={scope === 'enterprise' ? '' : String(scope)}
            onChange={(e) => setScope(e.target.value ? Number(e.target.value) : 'enterprise')}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">Company-wide (all departments)</option>
            {(workingDays?.departments || []).map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>

          <div className="flex flex-wrap gap-2">
            {WEEKDAY_NAMES.map((name, idx) => {
              const active = activeWorkingDays.includes(jsToPy(idx));
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => toggleWeekday(idx)}
                  disabled={!workingDays || loading}
                  className={`h-9 rounded-full border px-4 text-sm font-medium transition-colors ${
                    active
                      ? 'border-primary/40 bg-primary/10 text-primary'
                      : 'border-border text-muted-foreground hover:bg-muted/60'
                  }`}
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

        <div>
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <button type="button" onClick={goPrev} className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted/50" aria-label="Previous month">
                <ChevronLeft className="size-4" />
              </button>
              <span className="text-sm font-semibold min-w-[130px] text-center">
                {MONTH_NAMES[view.month]} {view.year}
              </span>
              <button type="button" onClick={goNext} className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted/50" aria-label="Next month">
                <ChevronRight className="size-4" />
              </button>
            </div>
            <span className="text-xs text-muted-foreground">Click a day to add a holiday</span>
          </div>

          <div className="grid grid-cols-7 gap-1">
            {WEEKDAY_NAMES.map((name) => (
              <div key={name} className="text-center text-xs font-medium text-muted-foreground py-1">{name}</div>
            ))}
            {cells.map((day, index) => {
              if (day === null) return <div key={`empty-${index}`} className="h-16" />;
              const key = dateKey(view.year, view.month, day);
              const holiday = holidaysByDate.get(key);
              const isWorking = activeWorkingDays.includes(jsToPy(new Date(view.year, view.month, day).getDay()));

              let cellClass = 'border-border/60 bg-background hover:bg-muted/50 ';
              if (holiday) {
                cellClass = 'border-emerald-300/60 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300 ';
              } else if (!isWorking) {
                cellClass = 'border-border/60 bg-muted/30 text-muted-foreground hover:bg-muted/60 ';
              }

              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    if (holiday) {
                      if (confirm(`Delete holiday "${holiday.name}"?`)) void deleteHoliday(holiday.id);
                    } else {
                      setAddDate(key);
                    }
                  }}
                  className={`flex min-h-16 flex-col items-start justify-between rounded-md border p-1.5 text-left text-sm ${cellClass}`}
                  title={holiday ? `${holiday.name}${holiday.date_bs ? ` (BS ${holiday.date_bs})` : ''} — click to delete` : 'Click to add holiday'}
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
        </div>

        {addDate && (
          <div className="space-y-3 rounded-lg border border-border p-4">
            <div className="text-sm font-medium">
              Add holiday on <span className="text-primary">{addDate}</span>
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

        <div className="space-y-2">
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
                .map((h) => (
                  <span
                    key={h.id}
                    className="inline-flex items-center gap-2 rounded-full border border-emerald-300/50 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"
                  >
                    {h.name} — {h.date}
                    {h.date_bs ? ` (BS ${h.date_bs})` : ''}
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
                ))}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
