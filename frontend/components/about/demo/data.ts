// Sample data for the interactive product demo on the About page.
// Everything here is fictional and lives only in the browser: nothing is
// sent to the API and nothing persists between visits. The rules (working
// days, holidays, leave, salary) mirror the real backend so the numbers the
// demo shows are the numbers EasyHajir would show.

import { getDaysInMonth, getFirstDayOfMonth } from 'bs-ad-calendar-react';
import { adToBS, bsToAD } from '@/lib/date-utils';

export const ENTERPRISE = 'Himalayan Traders';
export const ADMIN_NAME = 'Anjali';

export type Branch = 'ktm' | 'pkr' | 'brt';
export type Dept = 'eng' | 'sales' | 'fin' | 'ops' | 'hr';

export const BRANCHES: Record<Branch, string> = {
  ktm: 'Kathmandu HQ',
  pkr: 'Pokhara',
  brt: 'Biratnagar',
};

export const DEPTS: Record<Dept, string> = {
  eng: 'Engineering',
  sales: 'Sales',
  fin: 'Finance',
  ops: 'Operations',
  hr: 'Human Resources',
};

export type Employee = {
  id: number;
  code: number;
  name: string;
  role: string;
  dept: Dept;
  branch: Branch;
  salaryType: 'monthly' | 'hourly';
  monthlySalary: number;
  hourlyRate: number;
  overtimeRate: number;
  /** Balance carried in from earlier months (earned but not yet paid). */
  openingDue: number;
  isAdmin?: boolean;
};

const emp = (
  id: number, name: string, role: string, dept: Dept, branch: Branch,
  pay: { monthly?: number; hourly?: number; ot?: number }, openingDue: number, isAdmin = false,
): Employee => ({
  id, code: 100 + id, name, role, dept, branch,
  salaryType: pay.hourly ? 'hourly' : 'monthly',
  monthlySalary: pay.monthly ?? 0,
  hourlyRate: pay.hourly ?? 0,
  overtimeRate: pay.ot ?? 0,
  openingDue,
  isAdmin,
});

export const EMPLOYEES: Employee[] = [
  emp(1, 'Aarati Shrestha', 'Senior Engineer', 'eng', 'ktm', { monthly: 85000 }, 0),
  emp(2, 'Anjali Poudel', 'HR Manager', 'hr', 'ktm', { monthly: 55000 }, 0, true),
  emp(3, 'Bikash Thapa', 'Backend Engineer', 'eng', 'ktm', { monthly: 72000 }, 12000),
  emp(4, 'Dipesh Tamang', 'Warehouse Lead', 'ops', 'pkr', { hourly: 220, ot: 330 }, 8360),
  emp(5, 'Hari Bhandari', 'Engineering Lead', 'eng', 'ktm', { monthly: 95000 }, 0),
  emp(6, 'Kamala Bhattarai', 'Field Associate', 'ops', 'brt', { hourly: 200, ot: 300 }, 4800),
  emp(7, 'Nisha Rai', 'Sales Executive', 'sales', 'brt', { monthly: 42000 }, 0),
  emp(8, 'Pooja Yadav', 'Finance Officer', 'fin', 'brt', { monthly: 50000 }, -5000),
  emp(9, 'Prakash Adhikari', 'Accountant', 'fin', 'ktm', { monthly: 58000 }, 0),
  emp(10, 'Rajesh Karki', 'Sales Executive', 'sales', 'ktm', { monthly: 48000 }, 0),
  emp(11, 'Roshan Magar', 'Area Sales Lead', 'sales', 'pkr', { monthly: 44000 }, 0),
  emp(12, 'Sabina Maharjan', 'Accounts Officer', 'fin', 'ktm', { monthly: 46000 }, 3000),
  emp(13, 'Sujata Gurung', 'QA Engineer', 'eng', 'pkr', { monthly: 64000 }, 0),
  emp(14, 'Suman Lama', 'Logistics Associate', 'ops', 'ktm', { hourly: 240, ot: 360 }, 0),
];

export const employeeById = (id: number) => EMPLOYEES.find((e) => e.id === id)!;
export const firstName = (name: string) => name.split(' ')[0];

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------

export const BS_MONTHS = [
  'Baisakh', 'Jestha', 'Asar', 'Shrawan', 'Bhadra', 'Aswin',
  'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra',
];
export const AD_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
export const AD_MONTHS_SHORT = AD_MONTHS.map((m) => m.slice(0, 3));
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// The demo is pinned to one day so its sample data always lines up.
export const DEMO_YEAR = 2083;
export const DEMO_MONTH = 8; // Poush (0-based)
export const DEMO_DAY = 6;
export const DEMO_TODAY = bsToAD(DEMO_YEAR, DEMO_MONTH + 1, DEMO_DAY); // 21 Dec 2026

export const monthDays = (year: number, month0: number) => getDaysInMonth('BS', year, month0);
export const monthFirstWeekday = (year: number, month0: number) => getFirstDayOfMonth('BS', year, month0);
export const dayDate = (day: number, month0 = DEMO_MONTH) => bsToAD(DEMO_YEAR, month0 + 1, day);

const pad = (n: number) => String(n).padStart(2, '0');
export const isoAD = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const isoBS = (d: Date) => {
  const b = adToBS(d);
  return `${b.year}-${pad(b.month)}-${pad(b.day)}`;
};
export const bsLabel = (d: Date) => {
  const bs = adToBS(d);
  return `${BS_MONTHS[bs.month - 1]} ${bs.day}, ${bs.year}`;
};
export const adLabel = (d: Date) => `${AD_MONTHS_SHORT[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
export const dateIn = (d: Date, cal: 'ad' | 'bs') => (cal === 'ad' ? isoAD(d) : isoBS(d));

/** "Poush 11 – 12" style range inside the demo month. */
export function bsRange(from: number, to: number) {
  const m = BS_MONTHS[DEMO_MONTH];
  return from === to ? `${m} ${from}` : `${m} ${from} – ${to}`;
}
export function adRange(from: number, to: number) {
  const a = dayDate(from);
  const b = dayDate(to);
  const left = `${AD_MONTHS_SHORT[a.getMonth()]} ${a.getDate()}`;
  if (from === to) return left;
  return a.getMonth() === b.getMonth() ? `${left} – ${b.getDate()}` : `${left} – ${AD_MONTHS_SHORT[b.getMonth()]} ${b.getDate()}`;
}

// ---------------------------------------------------------------------------
// Working days: one company-wide week, optionally overridden per branch
// (Settings → Working Days → "Apply to").
// ---------------------------------------------------------------------------

export type WeeklyOff = { company: number[]; branch: Partial<Record<Branch, number[]>> };
export const INITIAL_WEEKLY_OFF: WeeklyOff = { company: [6], branch: {} };

export const offDaysFor = (e: Employee, wo: WeeklyOff) => wo.branch[e.branch] ?? wo.company;

// ---------------------------------------------------------------------------
// Holidays: company-wide, like the real Holiday model (public / company /
// optional, optionally repeating every year).
// ---------------------------------------------------------------------------

export type HolidayType = 'public' | 'company' | 'optional';

export type Holiday = {
  id: number;
  name: string;
  month: number; // 0-based BS month
  day: number;
  type: HolidayType;
  yearly: boolean;
};

export const INITIAL_HOLIDAYS: Holiday[] = [
  { id: 1, name: 'Christmas', month: 8, day: 10, type: 'public', yearly: true },
  { id: 2, name: 'Tamu Lhosar', month: 8, day: 15, type: 'public', yearly: false },
  { id: 3, name: 'Company Foundation Day', month: 8, day: 20, type: 'company', yearly: true },
  { id: 4, name: 'Prithvi Jayanti', month: 8, day: 27, type: 'public', yearly: true },
  { id: 5, name: 'Maghe Sankranti', month: 9, day: 1, type: 'public', yearly: false },
  { id: 6, name: 'Shahid Diwas', month: 9, day: 16, type: 'public', yearly: true },
  { id: 7, name: 'Sonam Lhosar', month: 9, day: 24, type: 'optional', yearly: false },
  { id: 8, name: 'Prajatantra Diwas', month: 10, day: 7, type: 'public', yearly: true },
  { id: 9, name: 'Year-end Stock Count', month: 10, day: 15, type: 'company', yearly: false },
  { id: 10, name: 'Maha Shivaratri', month: 10, day: 22, type: 'public', yearly: false },
];

export const HOLIDAY_TYPES: Record<HolidayType, string> = {
  public: 'Public',
  company: 'Company',
  optional: 'Optional',
};

export function holidayOn(holidays: Holiday[], d: Date) {
  const bs = adToBS(d);
  if (bs.year !== DEMO_YEAR) return undefined;
  return holidays.find((h) => h.month === bs.month - 1 && h.day === bs.day);
}

/** Working days in a BS month for one employee: not a weekly off and not a holiday. */
export function workingDaysFor(e: Employee, holidays: Holiday[], wo: WeeklyOff, month0 = DEMO_MONTH, upToDay?: number) {
  const off = offDaysFor(e, wo);
  const total = monthDays(DEMO_YEAR, month0);
  const last = upToDay ?? total;
  let working = 0;
  let weeklyOffs = 0;
  let hols = 0;
  for (let d = 1; d <= last; d++) {
    if (off.includes(dayDate(d, month0).getDay())) { weeklyOffs++; continue; }
    if (holidays.some((h) => h.month === month0 && h.day === d)) { hols++; continue; }
    working++;
  }
  return { working, weeklyOffs, holidays: hols, total };
}

// ---------------------------------------------------------------------------
// Leave
// ---------------------------------------------------------------------------

export type LeaveType = 'annual' | 'sick' | 'casual' | 'unpaid';
export const LEAVE_TYPES: Record<LeaveType, { label: string; paid: boolean; quota: number }> = {
  annual: { label: 'Annual Leave', paid: true, quota: 18 },
  sick: { label: 'Sick Leave', paid: true, quota: 12 },
  casual: { label: 'Casual Leave', paid: true, quota: 6 },
  unpaid: { label: 'Unpaid Leave', paid: false, quota: 30 },
};

export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type LeaveRequest = {
  id: number;
  employeeId: number;
  type: LeaveType;
  from: number; // BS day in DEMO_MONTH
  to: number;
  reason: string;
  status: LeaveStatus;
  rejectedReason?: string;
};

export const INITIAL_LEAVES: LeaveRequest[] = [
  { id: 1, employeeId: 13, type: 'annual', from: 11, to: 12, reason: 'Family puja in Pokhara', status: 'pending' },
  { id: 2, employeeId: 10, type: 'sick', from: 8, to: 8, reason: 'Fever, doctor visit', status: 'pending' },
  { id: 3, employeeId: 9, type: 'casual', from: 21, to: 21, reason: 'Bank and land office work', status: 'pending' },
  { id: 4, employeeId: 7, type: 'unpaid', from: 2, to: 3, reason: 'Family emergency in Dharan', status: 'pending' },
  { id: 5, employeeId: 1, type: 'annual', from: 2, to: 3, reason: 'Short trip to Chitwan', status: 'approved' },
  { id: 6, employeeId: 2, type: 'sick', from: 4, to: 4, reason: 'Migraine', status: 'approved' },
  { id: 7, employeeId: 11, type: 'casual', from: 6, to: 6, reason: "Sister's wedding", status: 'approved' },
  { id: 8, employeeId: 3, type: 'annual', from: 16, to: 18, reason: 'Trek to Poon Hill', status: 'approved' },
  { id: 9, employeeId: 12, type: 'casual', from: 1, to: 1, reason: 'Personal work', status: 'rejected', rejectedReason: 'Month-end closing that day' },
];

/** Leave used earlier in the year, before the demo month. */
export const USED_BEFORE: Record<number, Partial<Record<LeaveType, number>>> = {
  1: { annual: 7, sick: 2, casual: 1 },
  3: { annual: 4, sick: 1, casual: 3 },
  5: { annual: 9, sick: 5, casual: 2 },
  7: { annual: 16, sick: 4, casual: 5 },
  9: { annual: 3, casual: 5 },
  10: { annual: 6, sick: 11, casual: 2 },
  13: { annual: 15, sick: 3 },
};

/** Working days a leave covers (weekly offs and holidays inside it don't count). */
export function leaveWorkingDays(l: LeaveRequest, holidays: Holiday[], wo: WeeklyOff, upToDay?: number) {
  const e = employeeById(l.employeeId);
  const off = offDaysFor(e, wo);
  let n = 0;
  for (let d = l.from; d <= Math.min(l.to, upToDay ?? l.to); d++) {
    const date = dayDate(d);
    if (off.includes(date.getDay()) || holidayOn(holidays, date)) continue;
    n++;
  }
  return n;
}

export function usedLeave(e: Employee, type: LeaveType, leaves: LeaveRequest[], holidays: Holiday[], wo: WeeklyOff) {
  const before = USED_BEFORE[e.id]?.[type] ?? 0;
  const now = leaves
    .filter((l) => l.employeeId === e.id && l.type === type && l.status === 'approved')
    .reduce((s, l) => s + leaveWorkingDays(l, holidays, wo), 0);
  return before + now;
}

export function leaveOn(leaves: LeaveRequest[], e: Employee, d: Date) {
  const bs = adToBS(d);
  if (bs.year !== DEMO_YEAR || bs.month - 1 !== DEMO_MONTH) return undefined;
  return leaves.find((l) => l.employeeId === e.id && l.status === 'approved' && bs.day >= l.from && bs.day <= l.to);
}

// ---------------------------------------------------------------------------
// Attendance (deterministic pseudo-random so the demo looks the same each visit)
// ---------------------------------------------------------------------------

function rand(seed: number) {
  let t = (seed + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export const SHIFT_START = 9 * 60 + 30; // 09:30
export const SHIFT_END = 17 * 60 + 30; // 17:30
export const GRACE_MIN = 10;

// Staff who haven't punched in today, so the dashboard has an absence to show.
const TODAY_NO_SHOW = [12];
// Simulated clock for "today": punches after this time haven't happened yet.
export const NOW_MIN = 14 * 60 + 5;

export type AttendanceStatus = 'present' | 'late' | 'absent' | 'leave' | 'off' | 'holiday';

export type AttendanceRow = {
  employee: Employee;
  status: AttendanceStatus;
  checkIn?: number; // minutes after midnight
  checkOut?: number;
  breakOut?: number;
  breakIn?: number;
  lateBy: number;
  earlyBy: number;
  note?: string;
};

export function attendanceFor(
  e: Employee,
  date: Date,
  holidays: Holiday[],
  wo: WeeklyOff,
  leaves: LeaveRequest[],
): AttendanceRow {
  const base = { employee: e, lateBy: 0, earlyBy: 0 };
  const isToday = isoAD(date) === isoAD(DEMO_TODAY);
  if (offDaysFor(e, wo).includes(date.getDay())) return { ...base, status: 'off', note: 'Weekly off' };
  const hol = holidayOn(holidays, date);
  if (hol) return { ...base, status: 'holiday', note: hol.name };
  const lv = leaveOn(leaves, e, date);
  if (lv) return { ...base, status: 'leave', note: LEAVE_TYPES[lv.type].label };

  const seed = e.id * 1000 + Math.floor(date.getTime() / 86400000);
  if (rand(seed) < 0.06 || (isToday && TODAY_NO_SHOW.includes(e.id))) return { ...base, status: 'absent' };

  let checkIn = SHIFT_START + Math.round((rand(seed + 1) - 0.65) * 30);
  if (rand(seed + 2) < 0.2) checkIn += 12 + Math.round(rand(seed + 3) * 45);
  const lateBy = Math.max(0, checkIn - SHIFT_START);
  const late = lateBy > GRACE_MIN;

  let checkOut: number | undefined = SHIFT_END + Math.round((rand(seed + 4) - 0.25) * 50);
  if (rand(seed + 5) < 0.12) checkOut -= 25 + Math.round(rand(seed + 6) * 60);
  const breakOut = 12 * 60 + 10 + Math.round(rand(seed + 7) * 50);
  const breakIn = breakOut + 25 + Math.round(rand(seed + 8) * 20);
  if (isToday) checkOut = undefined;
  const earlyBy = checkOut ? Math.max(0, SHIFT_END - checkOut) : 0;

  return {
    ...base,
    status: late ? 'late' : 'present',
    checkIn,
    checkOut,
    breakOut: isToday && breakOut > NOW_MIN ? undefined : breakOut,
    breakIn: isToday && breakIn > NOW_MIN ? undefined : breakIn,
    lateBy: late ? lateBy : 0,
    earlyBy,
  };
}

export function hoursWorked(r: AttendanceRow) {
  if (r.checkIn === undefined) return 0;
  const end = r.checkOut ?? NOW_MIN;
  const brk = r.breakOut !== undefined && r.breakIn !== undefined ? r.breakIn - r.breakOut : 0;
  return Math.max(0, (end - r.checkIn - brk) / 60);
}

export const fmtTime = (m?: number) => {
  if (m === undefined) return '-';
  const h = Math.floor(m / 60);
  const mm = m % 60;
  const ampm = h >= 12 ? 'PM' : 'AM';
  return `${pad(((h + 11) % 12) + 1)}:${pad(mm)} ${ampm}`;
};
export const fmtDur = (m: number) => `${Math.floor(m / 60)}h ${pad(m % 60)}m`;

/** What an hourly employee earns for one checked-out day. */
export function dailyPay(e: Employee, r: AttendanceRow) {
  return Math.round(hoursWorked(r) * e.hourlyRate);
}

// ---------------------------------------------------------------------------
// Payroll: mirrors backend/transaction/services.py compute_monthly_salary
//   monthly: per_day = salary / working_days; deduction = absent × per_day.
//            Only elapsed working days count; paid leave counts as present,
//            unpaid leave as absent.
//   hourly:  paid per day at checkout; off-days and holidays at the OT rate.
// ---------------------------------------------------------------------------

/** Extra absences the visitor adds from the pay run, per employee. */
export type ExtraAbsences = Record<number, number>;

export function computePay(
  e: Employee,
  holidays: Holiday[],
  wo: WeeklyOff,
  leaves: LeaveRequest[],
  extra: ExtraAbsences,
) {
  const wd = workingDaysFor(e, holidays, wo);
  const elapsed = workingDaysFor(e, holidays, wo, DEMO_MONTH, DEMO_DAY);
  const upcoming = wd.working - elapsed.working;

  let present = 0;
  let paidLeave = 0;
  let unpaidLeave = 0;
  let absentFromRoll = 0;
  let hours = 0;
  let earned = 0;
  for (let d = 1; d <= DEMO_DAY; d++) {
    const r = attendanceFor(e, dayDate(d), holidays, wo, leaves);
    if (r.status === 'present' || r.status === 'late') {
      present++;
      // Hourly staff are paid when they check out, so today isn't paid yet.
      if (r.checkOut !== undefined) {
        hours += hoursWorked(r);
        earned += dailyPay(e, r);
      }
    }
    else if (r.status === 'absent') absentFromRoll++;
    else if (r.status === 'leave') {
      const lv = leaveOn(leaves, e, dayDate(d));
      if (lv && LEAVE_TYPES[lv.type].paid) paidLeave++;
      else unpaidLeave++;
    }
  }
  const extraAbs = e.salaryType === 'monthly' ? Math.min(extra[e.id] ?? 0, present) : 0;
  present -= extraAbs;
  const absent = absentFromRoll + unpaidLeave + extraAbs;

  if (e.salaryType === 'monthly') {
    const perDay = wd.working ? Math.round((e.monthlySalary / wd.working) * 100) / 100 : 0;
    const deduction = Math.round(absent * perDay * 100) / 100;
    return {
      type: 'monthly' as const,
      working: wd.working, upcoming, present, paidLeave, unpaidLeave, absent,
      perDay, deduction, gross: e.monthlySalary, net: e.monthlySalary - deduction, hours: 0,
    };
  }
  return {
    type: 'hourly' as const,
    working: wd.working, upcoming, present, paidLeave, unpaidLeave, absent,
    perDay: 0, deduction: 0, gross: earned, net: earned, hours: Math.round(hours * 10) / 10,
  };
}

export type Pay = ReturnType<typeof computePay>;

// ---------------------------------------------------------------------------
// Transactions (salary postings and payments)
// ---------------------------------------------------------------------------

export type Txn = {
  id: number;
  employeeId: number;
  day: number; // BS day in DEMO_MONTH, or 0 for the opening balance
  amount: number;
  desc: string;
  kind: 'salary' | 'deduction' | 'daily' | 'payment' | 'opening';
};

export function initialTransactions(): Txn[] {
  const out: Txn[] = [];
  let id = 1;
  for (const e of EMPLOYEES) {
    if (e.openingDue) out.push({ id: id++, employeeId: e.id, day: 0, amount: e.openingDue, desc: 'Balance brought forward from Mangsir', kind: 'opening' });
  }
  out.push({ id: id++, employeeId: 3, day: 2, amount: -12000, desc: 'Cash advance', kind: 'payment' });
  out.push({ id: id++, employeeId: 12, day: 5, amount: -3000, desc: 'Paid by bank transfer', kind: 'payment' });
  return out;
}

export type LedgerEntry = Txn & { balance: number };

/**
 * One employee's ledger for the demo month: stored transactions plus the
 * daily postings hourly staff get automatically at checkout.
 */
export function employeeLedger(
  e: Employee,
  txns: Txn[],
  holidays: Holiday[],
  wo: WeeklyOff,
  leaves: LeaveRequest[],
): LedgerEntry[] {
  const rows: Txn[] = txns.filter((t) => t.employeeId === e.id);
  if (e.salaryType === 'hourly') {
    for (let d = 1; d <= DEMO_DAY; d++) {
      const r = attendanceFor(e, dayDate(d), holidays, wo, leaves);
      if (r.checkOut === undefined) continue;
      rows.push({
        id: -(e.id * 100 + d),
        employeeId: e.id,
        day: d,
        amount: dailyPay(e, r),
        desc: `Daily salary: ${hoursWorked(r).toFixed(2)} hrs × Rs. ${e.hourlyRate}`,
        kind: 'daily',
      });
    }
  }
  rows.sort((a, b) => a.day - b.day || a.id - b.id);
  let bal = 0;
  return rows.map((t) => ({ ...t, balance: (bal += t.amount) }));
}

export const dueFor = (e: Employee, txns: Txn[], holidays: Holiday[], wo: WeeklyOff, leaves: LeaveRequest[]) =>
  employeeLedger(e, txns, holidays, wo, leaves).reduce((s, t) => s + t.amount, 0);
