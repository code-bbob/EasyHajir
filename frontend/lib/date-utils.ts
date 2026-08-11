/**
 * Date utilities for AD (Gregorian) and BS (Nepali) calendar conversions.
 *
 * Conversion delegates to `bs-ad-calendar-react` (which wraps
 * `nepali-datetime`) so every page shares the exact same authoritative
 * AD<->BS mapping used by the BS calendar picker and the monthly
 * attendance reports.
 */

import { createDateOutput, getDaysInMonth, getTodayDate } from 'bs-ad-calendar-react';
import { NEPALI_MONTHS } from 'bs-ad-calendar-react';

export function getNepaliMonthDays(year: number, month: number): number {
  // getDaysInMonth expects a 0-based month.
  return getDaysInMonth('BS', year, month - 1);
}

export function adToBS(date: Date): { year: number; month: number; day: number } {
  const out = createDateOutput('AD', date.getFullYear(), date.getMonth(), date.getDate(), NEPALI_MONTHS);
  const [year, month, day] = out.bs.split('-').map((part) => Number(part));
  return { year, month, day };
}

export function bsToAD(year: number, month: number, day: number): Date {
  const out = createDateOutput('BS', year, month - 1, day, NEPALI_MONTHS);
  const [adYear, adMonth, adDay] = out.ad.split('-').map((part) => Number(part));
  return new Date(adYear, adMonth - 1, adDay);
}

export function formatADDate(date: Date, format: string = 'YYYY-MM-DD'): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  if (format === 'YYYY-MM-DD') return `${year}-${month}-${day}`;
  if (format === 'DD-MM-YYYY') return `${day}-${month}-${year}`;
  if (format === 'MM/DD/YYYY') return `${month}/${day}/${year}`;
  return `${year}-${month}-${day}`;
}

export function formatBSDate(year: number, month: number, day: number, format: string = 'YYYY-MM-DD'): string {
  const monthStr = String(month).padStart(2, '0');
  const dayStr = String(day).padStart(2, '0');

  if (format === 'YYYY-MM-DD') return `${year}-${monthStr}-${dayStr}`;
  if (format === 'DD-MM-YYYY') return `${dayStr}-${monthStr}-${year}`;
  if (format === 'MM/DD/YYYY') return `${monthStr}/${dayStr}/${year}`;
  return `${year}-${monthStr}-${dayStr}`;
}

export function parseDateString(dateStr: string): { year: number; month: number; day: number } | null {
  const parts = dateStr.replace(/\//g, '-').split('-');
  if (parts.length !== 3) return null;

  try {
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    const day = parseInt(parts[2], 10);

    if (month < 1 || month > 12 || day < 1 || day > 32) return null;
    return { year, month, day };
  } catch {
    return null;
  }
}

export function getFormattedDate(
  dateStr: string,
  preference: 'ad' | 'bs' = 'ad'
): { display: string; ad: string; bs: string } | null {
  // Parse as ISO date string (YYYY-MM-DD)
  try {
    const parts = dateStr.split('-');
    if (parts.length !== 3) return null;

    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    const day = parseInt(parts[2], 10);

    const date = new Date(year, month - 1, day);
    if (isNaN(date.getTime())) return null;

    const adStr = formatADDate(date, 'YYYY-MM-DD');
    const bsData = adToBS(date);
    const bsStr = formatBSDate(bsData.year, bsData.month, bsData.day, 'YYYY-MM-DD');

    return {
      display: preference === 'bs' ? bsStr : adStr,
      ad: adStr,
      bs: bsStr,
    };
  } catch {
    return null;
  }
}

/**
 * Get current date in both formats
 */
export function getTodayDates(): { ad: string; bs: string } {
  const today = new Date();
  const adStr = formatADDate(today, 'YYYY-MM-DD');
  const bsData = adToBS(today);
  const bsStr = formatBSDate(bsData.year, bsData.month, bsData.day, 'YYYY-MM-DD');
  return { ad: adStr, bs: bsStr };
}

/**
 * Get the current date in BS format via the shared calendar library
 * (same source the attendance reports and the BS picker use).
 */
export function getTodayInFormat(format: 'ad' | 'bs'): string {
  if (format === 'bs') {
    const today = getTodayDate('BS');
    return `${today.year}-${String(today.month + 1).padStart(2, '0')}-${String(today.day).padStart(2, '0')}`;
  }
  return getTodayDates().ad;
}

/**
 * Month-to-date range bounds (first day of the current month through today)
 * expressed in the requested calendar format:
 *  - 'ad': first day of the Gregorian month
 *  - 'bs': first day of the Nepali month
 */
export function getMonthToDateBounds(format: 'ad' | 'bs'): { startDate: string; endDate: string } {
  if (format === 'bs') {
    const today = new Date();
    const bsData = adToBS(today);
    return {
      startDate: formatBSDate(bsData.year, bsData.month, 1, 'YYYY-MM-DD'),
      endDate: formatBSDate(bsData.year, bsData.month, bsData.day, 'YYYY-MM-DD'),
    };
  }
  const now = new Date();
  return {
    startDate: formatADDate(new Date(now.getFullYear(), now.getMonth(), 1), 'YYYY-MM-DD'),
    endDate: formatADDate(now, 'YYYY-MM-DD'),
  };
}
