'use client';

/* eslint-disable @next/next/no-img-element -- same plain <img> logo as the app sidebar */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight, Calendar1Icon, CalendarOff, ChevronDown, ChevronRight, LayoutGrid, Lightbulb, ListChecks,
  PanelLeftIcon, RotateCcw, Settings, Users, Wallet,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { PersonAvatar } from '@/components/ledger';
import { DemoContext, type DemoState, type ModuleId } from './context';
import {
  ADMIN_NAME, BRANCHES, DEMO_TODAY, DEPTS, EMPLOYEES, ENTERPRISE, INITIAL_HOLIDAYS, INITIAL_LEAVES,
  INITIAL_WEEKLY_OFF, attendanceFor, initialTransactions, isoAD,
  type Branch, type Dept, type ExtraAbsences, type WeeklyOff,
} from './data';
import { DashboardModule } from './DashboardModule';
import { AttendanceModule } from './AttendanceModule';
import { LeaveModule } from './LeaveModule';
import { StaffModule } from './StaffModule';
import { TransactionsModule } from './TransactionsModule';
import { PayrollModule } from './PayrollModule';
import { SettingsModule } from './SettingsModule';

const NAV: { id: Exclude<ModuleId, 'settings'>; label: string; Icon: typeof Users }[] = [
  { id: 'dashboard', label: 'Dashboard', Icon: LayoutGrid },
  { id: 'attendance', label: 'Attendance', Icon: ListChecks },
  { id: 'leave', label: 'Leave', Icon: CalendarOff },
  { id: 'staff', label: 'Staff Directory', Icon: Users },
  { id: 'transactions', label: 'Transactions', Icon: ArrowLeftRight },
  { id: 'payroll', label: 'Payroll', Icon: Wallet },
];

const PATHS: Record<ModuleId, string> = {
  dashboard: '/',
  attendance: '/attendance',
  leave: '/leave',
  staff: '/staff',
  transactions: '/transactions',
  payroll: '/admin-payroll',
  settings: '/settings',
};

/** Guided tour shown above the app: these are demo hints, not part of the product. */
const TOUR: { id: ModuleId; label: string; hint: string }[] = [
  { id: 'dashboard', label: 'Overview', hint: 'Punches from the devices stream in live. Pick a branch in the sidebar and every number follows.' },
  { id: 'attendance', label: 'Attendance', hint: 'Step back through earlier days, switch AD/BS, and open the late, early and monthly reports.' },
  { id: 'settings', label: 'Holidays', hint: 'Click a day to add a holiday or make Friday an off-day, then open Payroll: working days and per-day rates change.' },
  { id: 'leave', label: 'Leave', hint: "Approve Nisha's unpaid leave and watch it land in her salary on the pay run." },
  { id: 'payroll', label: 'Payroll', hint: 'Open a row to see how pay is worked out, add an absence, then post salaries to the ledger.' },
  { id: 'transactions', label: 'Ledger', hint: 'Every posting and payment, with a running balance per employee.' },
];

const SIDEBAR_LABEL = 'px-1 font-mono text-[0.625rem] uppercase tracking-[0.14em] text-[#C7BFAC]/40';
const SIDEBAR_SELECT =
  'w-full bg-[#262119] border-none rounded-md px-2 py-1.5 text-sm text-[#C7BFAC] focus:ring-1 focus:ring-ochre outline-none cursor-pointer';

export function InteractiveDemo() {
  const [active, setActive] = useState<ModuleId>('dashboard');
  const [holidays, setHolidaysState] = useState(INITIAL_HOLIDAYS);
  const [weeklyOff, setWeeklyOff] = useState<WeeklyOff>(INITIAL_WEEKLY_OFF);
  const [leaves, setLeavesState] = useState(INITIAL_LEAVES);
  const [extraAbsences, setExtra] = useState<ExtraAbsences>({});
  const [txns, setTxnsState] = useState(initialTransactions);
  const [posted, setPostedState] = useState<number[]>([]);
  const [branch, setBranch] = useState<Branch | ''>('');
  const [dept, setDept] = useState<Dept | ''>('');
  const [focusEmployee, setFocusEmployee] = useState<number | null>(null);
  const [selectOpen, setSelectOpen] = useState(true);
  const [toastMsg, setToastMsg] = useState<{ id: number; text: string } | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  const toast = useCallback((text: string) => {
    setToastMsg({ id: Date.now(), text });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), 4200);
  }, []);
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  const go = useCallback((m: ModuleId, opts?: { employee?: number }) => {
    setActive(m);
    setFocusEmployee(opts?.employee ?? null);
    bodyRef.current?.scrollTo({ top: 0 });
  }, []);

  const reset = () => {
    setHolidaysState(INITIAL_HOLIDAYS);
    setWeeklyOff(INITIAL_WEEKLY_OFF);
    setLeavesState(INITIAL_LEAVES);
    setExtra({});
    setTxnsState(initialTransactions());
    setPostedState([]);
    setBranch('');
    setDept('');
    setResetKey((k) => k + 1);
    toast('Demo reset to its starting data.');
  };

  const staff = EMPLOYEES.filter((e) => (!branch || e.branch === branch) && (!dept || e.dept === dept));
  const presentToday = staff.filter((e) => {
    const s = attendanceFor(e, DEMO_TODAY, holidays, weeklyOff, leaves).status;
    return s === 'present' || s === 'late';
  }).length;

  const state: DemoState = {
    holidays,
    setHolidays: (fn) => setHolidaysState(fn),
    weeklyOff,
    setWeeklyOff,
    leaves,
    setLeaves: (fn) => setLeavesState(fn),
    extraAbsences,
    setExtraAbsence: (id, n) => setExtra((x) => ({ ...x, [id]: Math.max(0, n) })),
    txns,
    setTxns: (fn) => setTxnsState(fn),
    posted,
    setPosted: (fn) => setPostedState(fn),
    branch,
    dept,
    staff,
    go,
    focusEmployee,
    toast,
  };

  const tourStep = TOUR.find((t) => t.id === active);
  const scopeLabel = branch ? BRANCHES[branch] : dept ? DEPTS[dept] : 'Enterprise';

  const navButton = (id: ModuleId, label: string, Icon: typeof Users, compact = false) => {
    const on = active === id;
    return (
      <button
        key={id}
        onClick={() => go(id)}
        className={cn(
          'relative flex items-center gap-2.5 rounded-[7px] px-3 py-2 text-[0.84375rem] font-medium transition-colors whitespace-nowrap',
          compact ? '' : 'w-full',
          on
            ? 'bg-white/[0.06] text-white before:absolute before:left-0 before:top-1/2 before:h-5 before:w-[3px] before:-translate-y-1/2 before:rounded-full before:bg-ochre'
            : 'text-[#C7BFAC] hover:bg-white/[0.06] hover:text-white',
        )}
      >
        <Icon className={cn('size-4 shrink-0', on ? 'text-ochre' : 'opacity-75')} />
        {label}
      </button>
    );
  };

  return (
    <DemoContext.Provider value={state}>
      <div className="@container overflow-hidden rounded-2xl border border-ink/15 bg-paper text-left shadow-[0_30px_80px_-30px_rgba(28,25,23,0.45)]">
        {/* Browser chrome and tour: demo framing, not part of the product */}
        <div className="flex items-center gap-3 border-b border-white/5 bg-[#221C16] px-4 py-2.5">
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#8C3F30]" />
            <span className="h-2.5 w-2.5 rounded-full bg-ochre" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#3A6B52]" />
          </div>
          <span className="hidden flex-1 truncate text-center font-mono text-[11px] text-white/45 sm:block">
            app.easyhajir.com{PATHS[active]}
          </span>
          <button onClick={reset} className="ml-auto inline-flex items-center gap-1.5 font-mono text-[11px] text-white/60 hover:text-white sm:ml-0">
            <RotateCcw className="h-3 w-3" /> Reset demo
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-ochre-soft/60 px-4 py-2">
          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ochre">
            <Lightbulb className="h-3.5 w-3.5" /> Try it
          </span>
          <div className="flex gap-1 overflow-x-auto">
            {TOUR.map((t, i) => (
              <button
                key={t.id}
                onClick={() => go(t.id)}
                className={cn(
                  'whitespace-nowrap rounded-full px-2.5 py-0.5 font-mono text-[11px] transition-colors',
                  active === t.id ? 'bg-ink text-card' : 'text-ink/70 hover:bg-card',
                )}
              >
                {i + 1}. {t.label}
              </button>
            ))}
          </div>
          <p className="w-full text-[12px] text-ink/80 @3xl:w-auto @3xl:flex-1 @3xl:text-right">
            {tourStep?.hint ?? 'Use the sidebar like you would in the app.'}
          </p>
        </div>

        <div className="flex h-[780px]">
          {/* Sidebar: same markup as components/dashboard-sidebar.tsx */}
          <aside className="hidden w-[16rem] shrink-0 flex-col overflow-y-auto bg-[#1B1712] @4xl:flex">
            <div className="border-b border-white/[0.09] px-4 pb-5 pt-6">
              <div className="flex w-full items-center justify-between gap-2">
                <button onClick={() => go('dashboard')} className="flex min-w-0 items-center gap-2.5 rounded-md hover:opacity-80">
                  <img src="/cropped.png" alt="EasyHajir" className="size-9 shrink-0 rounded-[7px] object-contain" />
                  <span className="whitespace-nowrap font-heading text-[1.25rem] font-semibold italic leading-none tracking-tight text-white">
                    EasyHajir
                  </span>
                </button>
                <span className="-mr-1.5 ml-auto p-1.5 text-[#C7BFAC]/50">
                  <PanelLeftIcon className="size-4" />
                </span>
              </div>
              <span className="mt-1.5 block font-mono text-[0.625rem] uppercase tracking-[0.14em] text-[#C7BFAC]/40">{ENTERPRISE}</span>
            </div>

            <div className="px-4">
              <div className="pt-4">
                <button
                  onClick={() => { setBranch(''); setDept(''); }}
                  className="mb-1 inline-flex w-full items-center gap-2 rounded-full border border-ochre/40 bg-ochre/15 px-3 py-1.5 font-mono text-[0.75rem] text-[#E3B571] transition-colors hover:border-ochre/60"
                >
                  <span className="size-1.5 shrink-0 rounded-full bg-ochre" />
                  <span className="truncate">{scopeLabel}</span>
                </button>
                <button onClick={() => setSelectOpen((o) => !o)} className="mt-3 flex w-full items-center justify-between py-2">
                  <span className={SIDEBAR_LABEL}>Select</span>
                  <ChevronDown className={cn('size-3.5 text-[#C7BFAC]/40 transition-transform', !selectOpen && '-rotate-90')} />
                </button>
                {selectOpen && (
                  <div className="mt-2 space-y-2">
                    <label className="block space-y-1">
                      <span className="ml-0.5 block font-mono text-[0.625rem] font-semibold uppercase tracking-wider text-[#C7BFAC]/40">Branch</span>
                      <select value={branch} onChange={(e) => setBranch(e.target.value as Branch | '')} className={SIDEBAR_SELECT}>
                        <option value="" className="bg-[#1B1712]">All Branches</option>
                        {(Object.keys(BRANCHES) as Branch[]).map((b) => (
                          <option key={b} value={b} className="bg-[#1B1712]">{BRANCHES[b]}</option>
                        ))}
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span className="ml-0.5 block font-mono text-[0.625rem] font-semibold uppercase tracking-wider text-[#C7BFAC]/40">Department</span>
                      <select value={dept} onChange={(e) => setDept(e.target.value as Dept | '')} className={SIDEBAR_SELECT}>
                        <option value="" className="bg-[#1B1712]">All Departments</option>
                        {(Object.keys(DEPTS) as Dept[]).map((d) => (
                          <option key={d} value={d} className="bg-[#1B1712]">{DEPTS[d]}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}
              </div>

              <div className="mt-2">
                <div className="py-2"><span className={SIDEBAR_LABEL}>Platform</span></div>
                <nav className="mt-1 flex flex-col gap-0.5">
                  {NAV.map((n) => navButton(n.id, n.label, n.Icon))}
                </nav>
              </div>

              <div className="mt-2 pb-6">
                <div className="flex items-center justify-between py-2">
                  <span className={SIDEBAR_LABEL}>Staff</span>
                  <ChevronDown className="size-3.5 text-[#C7BFAC]/40" />
                </div>
                <div className="mt-1">
                  {staff.slice(0, 6).map((e) => (
                    <button
                      key={e.id}
                      onClick={() => go('staff', { employee: e.id })}
                      className="flex w-full items-center gap-2.5 rounded-md px-1.5 py-1.5 text-[0.8125rem] text-[#C7BFAC] transition-colors hover:bg-white/[0.06] hover:text-white"
                    >
                      <PersonAvatar name={e.name} id={e.id} size={24} />
                      <span className="truncate">{e.name}</span>
                      {e.isAdmin && <span className="ml-auto whitespace-nowrap font-mono text-[0.625rem] text-ochre">(Admin)</span>}
                    </button>
                  ))}
                  {staff.length > 6 && (
                    <button
                      onClick={() => go('staff')}
                      className="flex w-full items-center gap-1 rounded-md px-1.5 py-2 font-mono text-[0.6875rem] font-semibold uppercase tracking-wider text-ochre transition-colors hover:bg-white/[0.06]"
                    >
                      Show all {staff.length} staff <ChevronRight className="size-3" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </aside>

          <div className="relative flex min-w-0 flex-1 flex-col">
            {/* Compact nav for narrow screens, where the app uses a slide-out sidebar */}
            <nav className="flex gap-1 overflow-x-auto bg-[#1B1712] px-2 py-2 @4xl:hidden">
              {NAV.map((n) => navButton(n.id, n.label, n.Icon, true))}
            </nav>

            {/* Navbar: same markup as components/Navbar.tsx */}
            <div className="w-full border-b border-line bg-paper/95">
              <div className="mt-3 flex h-14 w-full items-center justify-between gap-3 px-4 @2xl:px-10">
                <span className="truncate font-mono text-xs text-muted">
                  <b className="font-heading text-xl font-bold italic text-ink">EasyHajir</b>
                  <span className="text-muted"> · Welcome, {ADMIN_NAME.toLowerCase()}</span>
                </span>
                <div className="flex items-center gap-2.5">
                  <div className="hidden items-center gap-2 @5xl:flex">
                    {[`${staff.length} staff`, `${presentToday} present`, `Updated ${isoAD(DEMO_TODAY)}`].map((item) => (
                      <span key={item} className="rounded-full border border-line bg-card px-3 py-1 font-mono text-[0.71875rem] text-muted">
                        {item}
                      </span>
                    ))}
                  </div>
                  <button
                    onClick={() => go('settings')}
                    title="Holidays calendar"
                    className={cn(
                      'hidden h-8 w-8 items-center justify-center rounded-full border @2xl:flex',
                      active === 'settings' ? 'border-ochre/50 bg-ochre-soft text-ochre' : 'border-line bg-card text-muted hover:text-ink',
                    )}
                  >
                    <Calendar1Icon className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => go('settings')}
                    title="Settings"
                    className="group relative flex h-9 w-9 items-center justify-center rounded-full bg-ink font-mono text-xs font-medium text-card hover:opacity-80"
                  >
                    {ADMIN_NAME[0]}
                    <span className="absolute -bottom-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full border border-line bg-card text-ink">
                      <Settings className="size-2.5" />
                    </span>
                  </button>
                </div>
              </div>
            </div>

            <div ref={bodyRef} className="@container min-h-0 flex-1 overflow-y-auto">
              <div key={`${active}-${resetKey}`} className="animate-in fade-in px-4 py-7 duration-300 @2xl:px-10">
                {active === 'dashboard' && <DashboardModule />}
                {active === 'attendance' && <AttendanceModule />}
                {active === 'leave' && <LeaveModule />}
                {active === 'staff' && <StaffModule />}
                {active === 'transactions' && <TransactionsModule />}
                {active === 'payroll' && <PayrollModule />}
                {active === 'settings' && <SettingsModule />}
              </div>
            </div>

            {toastMsg && (
              <div
                key={toastMsg.id}
                role="status"
                className="absolute bottom-5 left-1/2 max-w-[90%] -translate-x-1/2 rounded-lg bg-ink px-4 py-2.5 text-xs text-card shadow-lg animate-in fade-in slide-in-from-bottom-2 duration-300"
              >
                {toastMsg.text}
              </div>
            )}
          </div>
        </div>
      </div>
    </DemoContext.Provider>
  );
}
