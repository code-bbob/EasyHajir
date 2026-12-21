'use client';

import { useMemo, useState } from 'react';
import { Building2, CalendarDays, ChevronLeft, ChevronRight, SlidersHorizontal, Trash2, Wrench } from 'lucide-react';
import { adToBS, bsToAD } from '@/lib/date-utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CalendarToggle, npr } from '@/components/ledger';
import { cn } from '@/lib/utils';
import { useDemo } from './context';
import {
  AD_MONTHS, BRANCHES, BS_MONTHS, DEMO_MONTH, DEMO_TODAY, DEPTS, EMPLOYEES, HOLIDAY_TYPES, LEAVE_TYPES, WEEKDAYS,
  computePay, holidayOn, isoAD, isoBS, monthDays, offDaysFor, type Branch, type HolidayType,
} from './data';

type SettingsTab = 'departments' | 'holidays' | 'preferences' | 'leave-types';
const TABS: { id: SettingsTab; label: string; Icon: typeof Building2 }[] = [
  { id: 'departments', label: 'Departments', Icon: Building2 },
  { id: 'holidays', label: 'Working Days & Holidays', Icon: CalendarDays },
  { id: 'preferences', label: 'Preferences', Icon: Wrench },
  { id: 'leave-types', label: 'Leave Types', Icon: SlidersHorizontal },
];

// Months the demo calendar can show (BS 2083 Mangsir – Chaitra, AD Nov 2026 – Mar 2027).
const BS_RANGE = [7, 8, 9, 10, 11];
const AD_RANGE: [number, number][] = [[2026, 10], [2026, 11], [2027, 0], [2027, 1], [2027, 2]];

export function SettingsModule() {
  const [tab, setTab] = useState<SettingsTab>('holidays');
  return (
    <div>
      <h1 className="text-3xl font-semibold tracking-tight text-foreground">Settings</h1>
      <p className="mt-1 text-sm text-muted-foreground">Manage your enterprise&apos;s departments, working days, and preferences.</p>
      <div className="mb-6 mt-5 flex w-full items-center gap-1 overflow-x-auto rounded-xl border bg-muted/50 p-1 @3xl:w-fit">
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={cn(
              'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-4 py-1.5 text-sm font-medium transition-colors',
              tab === id ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Icon className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>
      {tab === 'holidays' && <WorkingDaysAndHolidays />}
      {tab === 'departments' && <Departments />}
      {tab === 'leave-types' && <LeaveTypes />}
      {tab === 'preferences' && <Preferences />}
    </div>
  );
}

function WorkingDaysAndHolidays() {
  const { holidays, setHolidays, weeklyOff, setWeeklyOff, toast } = useDemo();
  const [scope, setScope] = useState<'company' | Branch>('company');
  const saved = scope === 'company' ? weeklyOff.company : weeklyOff.branch[scope] ?? weeklyOff.company;
  const [staged, setStaged] = useState<number[] | null>(null);
  const days = staged ?? saved;
  const dirty = staged !== null && staged.join() !== saved.join();

  const [cal, setCal] = useState<'ad' | 'bs'>('bs');
  const [monthIdx, setMonthIdx] = useState(1); // Poush / December
  const [adding, setAdding] = useState<Date | null>(null);
  const [form, setForm] = useState({ name: '', type: 'public' as HolidayType, yearly: false });
  const [filter, setFilter] = useState<'all' | HolidayType | 'yearly'>('all');

  const cells = useMemo(() => {
    if (cal === 'bs') {
      const m = BS_RANGE[monthIdx];
      const n = monthDays(2083, m);
      const dates = Array.from({ length: n }, (_, i) => adFromBs(m, i + 1));
      return { title: `${BS_MONTHS[m]} 2083`, dates, lead: dates[0].getDay() };
    }
    const [y, m] = AD_RANGE[monthIdx];
    const n = new Date(y, m + 1, 0).getDate();
    const dates = Array.from({ length: n }, (_, i) => new Date(y, m, i + 1));
    return { title: `${AD_MONTHS[m]} ${y}`, dates, lead: dates[0].getDay() };
  }, [cal, monthIdx]);

  // Which week a cell uses: the scope picked above, so a branch's own off-days show.
  const offFor = scope === 'company' ? weeklyOff.company : weeklyOff.branch[scope] ?? weeklyOff.company;

  const save = () => {
    if (!staged) return;
    const next = scope === 'company'
      ? { ...weeklyOff, company: staged }
      : { ...weeklyOff, branch: { ...weeklyOff.branch, [scope]: staged } };
    setWeeklyOff(next);
    setStaged(null);
    const sample = EMPLOYEES.find((e) => e.salaryType === 'monthly' && (scope === 'company' || e.branch === scope))!;
    const pay = computePay(sample, holidays, next, [], {});
    toast(`Saved. ${BS_MONTHS[DEMO_MONTH]} now has ${pay.working} working days for ${scope === 'company' ? 'everyone' : BRANCHES[scope]}, so ${sample.name.split(' ')[0]}'s per-day rate is ${npr(pay.perDay)}.`);
  };

  const addHoliday = () => {
    if (!adding || !form.name.trim()) return;
    const bs = adToBS(adding);
    setHolidays((h) => [...h, { id: Date.now(), name: form.name.trim(), month: bs.month - 1, day: bs.day, type: form.type, yearly: form.yearly }]);
    toast(`Added ${form.name.trim()}. It's no longer a working day, so nobody is marked absent and per-day rates in that month go up.`);
    setAdding(null);
    setForm({ name: '', type: 'public', yearly: false });
  };

  const list = [...holidays]
    .filter((h) => filter === 'all' || (filter === 'yearly' ? h.yearly : h.type === filter))
    .sort((a, b) => a.month - b.month || a.day - b.day);

  return (
    <div>
      <h2 className="text-lg font-semibold">Working Days &amp; Holidays</h2>
      <p className="mb-4 text-sm text-muted-foreground">Configure which days count as working days and manage holidays.</p>
      <Card className="border-border/50 shadow-sm">
        <CardHeader><CardTitle className="font-heading text-xl">Working Days &amp; Holidays</CardTitle></CardHeader>
        <CardContent className="space-y-6">
          <div className="overflow-hidden rounded-xl border border-border/60">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-muted/35 px-5 py-3.5">
              <div>
                <p className="font-semibold">Working days</p>
                <p className="text-xs text-muted-foreground">{scope === 'company' ? 'Company-wide' : BRANCHES[scope]} · {7 - days.length} of 7 days</p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" disabled={!dirty} onClick={() => setStaged(null)}>Reset</Button>
                <Button size="sm" disabled={!dirty} onClick={save}>Save Working Days</Button>
              </div>
            </div>
            <div className="space-y-3 p-5">
              <label className="flex flex-wrap items-center gap-3">
                <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Apply to</span>
                <select value={scope} onChange={(e) => { setScope(e.target.value as 'company' | Branch); setStaged(null); }}
                  className="h-10 min-w-[260px] rounded-lg border border-input bg-background px-3 text-sm">
                  <option value="company">Company-wide (all branches &amp; departments)</option>
                  {(Object.keys(BRANCHES) as Branch[]).map((b) => <option key={b} value={b}>Branch: {BRANCHES[b]}</option>)}
                </select>
              </label>
              <p className="text-xs text-muted-foreground">Changes are staged below until you hit Save.</p>
              <div className="flex flex-wrap gap-2">
                {WEEKDAYS.map((w, i) => {
                  const off = days.includes(i);
                  return (
                    <button
                      key={w}
                      onClick={() => setStaged(off ? days.filter((d) => d !== i) : [...days, i].sort())}
                      disabled={!off && days.length >= 6}
                      className={cn(
                        'h-11 min-w-[3.25rem] rounded-full px-4 text-sm font-semibold transition-colors',
                        off ? 'bg-muted/30 text-ink/40 line-through' : 'bg-foreground text-background',
                      )}
                    >
                      {w}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">Off-days and holidays are paid at the overtime rate when an hourly employee works.</p>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-border/60">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-muted/35 px-5 py-3.5">
              <div>
                <p className="font-semibold">Holidays</p>
                <p className="text-xs text-muted-foreground">Click a day to add a holiday, click a holiday to remove it.</p>
              </div>
              <CalendarToggle value={cal} onChange={setCal} />
            </div>
            <div className="p-5">
              <div className="mb-3 flex items-center gap-3">
                <button onClick={() => setMonthIdx((i) => Math.max(0, i - 1))} disabled={monthIdx === 0} className="rounded p-1 text-muted-foreground hover:bg-muted disabled:opacity-30" aria-label="Previous month">
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <p className="font-semibold">{cells.title} <span className="text-xs font-normal text-muted-foreground">{cal.toUpperCase()}</span></p>
                <button onClick={() => setMonthIdx((i) => Math.min(4, i + 1))} disabled={monthIdx === 4} className="rounded p-1 text-muted-foreground hover:bg-muted disabled:opacity-30" aria-label="Next month">
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              {adding && (
                <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-ochre/40 bg-ochre-soft/40 p-3 animate-in fade-in">
                  <span className="text-sm font-medium">New holiday on {cal === 'bs' ? isoBS(adding) : isoAD(adding)}</span>
                  <input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && addHoliday()}
                    placeholder="Name, e.g. Udhauli Parva" className="h-8 min-w-[180px] flex-1 rounded-md border border-input bg-background px-2.5 text-sm" />
                  <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as HolidayType })} className="h-8 rounded-md border border-input bg-background px-2 text-sm">
                    {(Object.keys(HOLIDAY_TYPES) as HolidayType[]).map((t) => <option key={t} value={t}>{HOLIDAY_TYPES[t]}</option>)}
                  </select>
                  <label className="flex items-center gap-1.5 text-sm">
                    <input type="checkbox" checked={form.yearly} onChange={(e) => setForm({ ...form, yearly: e.target.checked })} /> Yearly
                  </label>
                  <Button size="sm" onClick={addHoliday} disabled={!form.name.trim()}>Add</Button>
                  <Button size="sm" variant="ghost" onClick={() => setAdding(null)}>Cancel</Button>
                </div>
              )}

              <div className="grid grid-cols-7 gap-1.5">
                {WEEKDAYS.map((w) => <div key={w} className="pb-1 text-center text-xs font-medium text-muted-foreground">{w}</div>)}
                {Array.from({ length: cells.lead }, (_, i) => <div key={`lead-${i}`} />)}
                {cells.dates.map((d) => {
                  const hol = holidayOn(holidays, d);
                  const off = offFor.includes(d.getDay());
                  const isToday = isoAD(d) === isoAD(DEMO_TODAY);
                  const bs = adToBS(d);
                  const num = cal === 'bs' ? bs.day : d.getDate();
                  const sub = cal === 'bs' ? d.getDate() : bs.day;
                  return (
                    <button
                      key={d.toISOString()}
                      onClick={() => {
                        if (hol) {
                          setHolidays((h) => h.filter((x) => x.id !== hol.id));
                          toast(`Removed ${hol.name}. That day is a working day again.`);
                        } else if (bs.year === 2083) {
                          setAdding(d);
                        }
                      }}
                      className={cn(
                        'relative flex h-14 flex-col justify-between rounded-lg border p-1.5 text-left transition-colors @3xl:h-16',
                        hol ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                          : off ? 'border-transparent bg-muted/40 text-ink/50 hover:bg-muted/50'
                            : 'border-border/70 hover:border-ochre/60 hover:bg-ochre-soft/30',
                        isToday && 'ring-2 ring-ochre',
                      )}
                      title={hol ? `${hol.name} (click to remove)` : off ? 'Weekly off' : 'Click to add a holiday'}
                    >
                      <span className="flex items-baseline justify-between text-xs">
                        <span className="font-medium">{num}</span>
                        <span className="text-[0.625rem] opacity-50">{sub}</span>
                      </span>
                      <span className="truncate text-[0.625rem] font-semibold">{hol ? `${hol.name}${hol.yearly ? ' *' : ''}` : off ? 'off' : ''}</span>
                    </button>
                  );
                })}
              </div>
              <div className="mt-4 flex flex-wrap gap-4 border-t border-border/60 pt-3 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5"><span className="size-3 rounded border border-rose-200 bg-rose-50" /> Holiday</span>
                <span className="flex items-center gap-1.5"><span className="size-3 rounded bg-muted/40" /> Weekly off</span>
                <span className="flex items-center gap-1.5"><span className="size-3 rounded border border-border" /> Working day</span>
                <span>* repeats yearly</span>
              </div>
            </div>
          </div>

          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold">All holidays <span className="font-mono text-xs font-normal text-muted-foreground">({list.length})</span></p>
              <div className="flex flex-wrap gap-1.5">
                {([['all', 'All'], ['public', 'Public'], ['company', 'Company'], ['optional', 'Optional'], ['yearly', 'Yearly']] as const).map(([v, label]) => (
                  <button key={v} onClick={() => setFilter(v)}
                    className={cn('h-7 rounded-full border px-3 text-xs transition-colors', filter === v ? 'border-foreground bg-foreground text-background' : 'border-border bg-background text-muted-foreground hover:text-foreground')}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {list.map((h) => {
                const d = adFromBs(h.month, h.day);
                return (
                  <span key={h.id} className="inline-flex items-center gap-2 rounded-full border border-rose-200 bg-rose-50/60 px-3 py-1 text-xs font-medium text-rose-700">
                    {h.name} — {isoAD(d)} (BS {isoBS(d)}){h.yearly && ' · yearly'}
                    <span className="rounded bg-white/70 px-1 text-[0.625rem] text-rose-600">{HOLIDAY_TYPES[h.type]}</span>
                    <button onClick={() => { setHolidays((all) => all.filter((x) => x.id !== h.id)); toast(`Removed ${h.name}.`); }} aria-label={`Remove ${h.name}`}>
                      <Trash2 className="size-3.5" />
                    </button>
                  </span>
                );
              })}
              {list.length === 0 && <p className="text-sm text-muted-foreground">No holidays match this filter.</p>}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function adFromBs(month0: number, day: number) {
  return bsToAD(2083, month0 + 1, day);
}

function Departments() {
  const { weeklyOff } = useDemo();
  return (
    <div className="space-y-3">
      {(Object.keys(DEPTS) as (keyof typeof DEPTS)[]).map((d) => {
        const people = EMPLOYEES.filter((e) => e.dept === d);
        return (
          <Card key={d} className="border-border/50 shadow-sm">
            <CardContent className="flex items-center justify-between pt-1">
              <div>
                <p className="font-medium">{DEPTS[d]}</p>
                <p className="text-sm text-muted-foreground">Arrival: 09:30:00 — Departure: 17:30:00 · {people.length} staff · off {offDaysFor(people[0], weeklyOff).map((i) => WEEKDAYS[i]).join(', ')}</p>
              </div>
              <span className="rounded-md bg-muted px-2.5 py-1 text-xs font-medium">Edit</span>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

function LeaveTypes() {
  return (
    <div className="space-y-3">
      {(Object.keys(LEAVE_TYPES) as (keyof typeof LEAVE_TYPES)[]).map((t) => (
        <Card key={t} className="border-border/50 shadow-sm">
          <CardContent className="flex items-center justify-between pt-1">
            <div>
              <p className="font-medium">{LEAVE_TYPES[t].label}</p>
              <p className="text-sm text-muted-foreground">{LEAVE_TYPES[t].quota} days a year · {LEAVE_TYPES[t].paid ? 'Paid, counts as present' : 'Unpaid, deducted like an absence'}</p>
            </div>
            <span className={cn('rounded-md px-2.5 py-1 text-xs font-medium', LEAVE_TYPES[t].paid ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700')}>
              {LEAVE_TYPES[t].paid ? 'Paid' : 'Unpaid'}
            </span>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function Preferences() {
  const [fmt, setFmt] = useState<'ad' | 'bs'>('bs');
  return (
    <Card className="border-border/50 shadow-sm">
      <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div>
          <p className="font-medium">Default calendar</p>
          <p className="text-sm text-muted-foreground">Used for dates, pay periods and reports. Everyone can still switch per page.</p>
        </div>
        <CalendarToggle value={fmt} onChange={setFmt} />
      </CardContent>
    </Card>
  );
}
