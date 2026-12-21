'use client';

import { createContext, useContext } from 'react';
import type { Branch, Dept, Employee, ExtraAbsences, Holiday, LeaveRequest, Txn, WeeklyOff } from './data';

export type ModuleId = 'dashboard' | 'attendance' | 'leave' | 'staff' | 'transactions' | 'payroll' | 'settings';

export type DemoState = {
  holidays: Holiday[];
  setHolidays: (fn: (h: Holiday[]) => Holiday[]) => void;
  weeklyOff: WeeklyOff;
  setWeeklyOff: (w: WeeklyOff) => void;
  leaves: LeaveRequest[];
  setLeaves: (fn: (l: LeaveRequest[]) => LeaveRequest[]) => void;
  extraAbsences: ExtraAbsences;
  setExtraAbsence: (id: number, n: number) => void;
  txns: Txn[];
  setTxns: (fn: (t: Txn[]) => Txn[]) => void;
  /** Employee ids whose salary for the demo month has been posted. */
  posted: number[];
  setPosted: (fn: (p: number[]) => number[]) => void;
  /** Sidebar "Select" filters, shared by every screen like in the app. */
  branch: Branch | '';
  dept: Dept | '';
  staff: Employee[];
  go: (m: ModuleId, opts?: { employee?: number }) => void;
  focusEmployee: number | null;
  toast: (msg: string) => void;
};

export const DemoContext = createContext<DemoState | null>(null);

export function useDemo() {
  const ctx = useContext(DemoContext);
  if (!ctx) throw new Error('useDemo must be used inside the demo');
  return ctx;
}
