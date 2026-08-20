"use client"

import * as React from "react"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { getTodayDate, getDaysInMonth, getFirstDayOfMonth } from "bs-ad-calendar-react"
import type { DateInfo } from "bs-ad-calendar-react"
import { createBsSelection, parseDateString, type CalendarSelection } from "@/lib/calendar-sync"
import { cn } from "@/lib/utils"

const BS_MONTH_NAMES = [
  "बैशाख",
  "जेठ",
  "असार",
  "श्रावण",
  "भाद्र",
  "आश्विन",
  "कार्तिक",
  "मंसिर",
  "पुष",
  "माघ",
  "फाल्गुन",
  "चैत",
]

const BS_WEEK_DAYS = ["आइत", "सोम", "मंगल", "बुध", "बिही", "शुक्र", "शनि"]
const NEPALI_DIGITS = ["०", "१", "२", "३", "४", "५", "६", "७", "८", "९"]

type MonthState = {
  year: number
  month: number
}

type NepaliBSCalendarProps = {
  selectedDate?: string
  onDateSelect?: (selection: CalendarSelection) => void
  variant?: "light" | "dark"
}

function toNepaliDigits(value: number | string) {
  return String(value).replace(/\d/g, (digit) => NEPALI_DIGITS[Number(digit)])
}

function createBsMonthGrid(today: DateInfo) {
  const year = today.year
  const month = today.month
  const daysInMonth = getDaysInMonth("BS", year, month)
  const firstDayWeekday = getFirstDayOfMonth("BS", year, month)

  const cells = [
    ...Array.from({ length: firstDayWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, index) => index + 1),
  ]

  return {
    bs: { year, month, day: today.day },
    cells,
  }
}

export function NepaliBSCalendar({ selectedDate, onDateSelect, variant = "light" }: NepaliBSCalendarProps) {
  const dark = variant === "dark"
  const today = React.useMemo(() => getTodayDate("BS"), [])
  const [displayMonth, setDisplayMonth] = React.useState<MonthState>(() => ({
    year: selectedDate ? parseDateString(selectedDate).year : today.year,
    month: selectedDate ? parseDateString(selectedDate).month : today.month,
  }))

  // Sync the displayed month/year whenever the selectedDate prop changes
  // (e.g. switching from AD→BS causes the parent to pass a new BS date string)
  React.useEffect(() => {
    if (selectedDate) {
      const parsed = parseDateString(selectedDate)
      if (Number.isFinite(parsed.year) && Number.isFinite(parsed.month)) {
        setDisplayMonth({ year: parsed.year, month: parsed.month })
      }
    } else {
      setDisplayMonth({ year: today.year, month: today.month })
    }
  }, [selectedDate, today.year, today.month])

  const { bs, cells } = React.useMemo(
    () => createBsMonthGrid({ ...today, year: displayMonth.year, month: displayMonth.month }),
    [displayMonth.month, displayMonth.year, today]
  )

  const selectedParts = React.useMemo(
    () => (selectedDate ? parseDateString(selectedDate) : null),
    [selectedDate]
  )

  const goToPreviousMonth = React.useCallback(() => {
    setDisplayMonth((current) => {
      if (current.month === 0) {
        return { year: current.year - 1, month: 11 }
      }

      return { year: current.year, month: current.month - 1 }
    })
  }, [])

  const goToNextMonth = React.useCallback(() => {
    setDisplayMonth((current) => {
      if (current.month === 11) {
        return { year: current.year + 1, month: 0 }
      }

      return { year: current.year, month: current.month + 1 }
    })
  }, [])

  const goToCurrentMonth = React.useCallback(() => {
    setDisplayMonth({ year: today.year, month: today.month })
  }, [today.month, today.year])

  const holidays = [
    { month: bs.month, date: 1 },
    { month: bs.month, date: 18 },
    { month: bs.month, date: 29 },
  ]

  const navBtnClass = dark
    ? "inline-flex size-7 items-center justify-center rounded-full text-sidebar-foreground/50 hover:text-sidebar-foreground hover:bg-white/[0.06] transition-colors"
    : "inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"

  return (
    <div className="w-full">
      <div className="mb-3 flex items-center justify-between gap-2 px-1">
        <button
          type="button"
          onClick={goToPreviousMonth}
          className={navBtnClass}
          aria-label="Previous BS month"
        >
          <ChevronLeftIcon className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={goToCurrentMonth}
          className={cn(
            "font-semibold text-foreground min-w-fit",
            dark ? "text-sm text-sidebar-foreground" : "text-lg"
          )}
        >
          {BS_MONTH_NAMES[bs.month]} {toNepaliDigits(bs.year)}
        </button>
        <button
          type="button"
          onClick={goToNextMonth}
          className={navBtnClass}
          aria-label="Next BS month"
        >
          <ChevronRightIcon className="size-3.5" />
        </button>
      </div>
      <div className={cn("rounded-xl p-3", dark ? "bg-white/[0.04]" : "bg-background shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]")}>
        <div className="mb-1 grid grid-cols-7 gap-1 text-center">
          {BS_WEEK_DAYS.map((day) => (
            <div
              key={day}
              className={cn(
                "flex h-7 items-center justify-center text-xs font-medium text-muted-foreground",
                dark && "w-full text-sidebar-foreground/40"
              )}
            >
              {day}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1">
          {cells.map((cell, index) => {
            if (cell === null) {
              return (
                <div
                  key={`empty-${index}`}
                  className="aspect-square w-full"
                />
              )
            }

            const isToday =
              today.year === bs.year && today.month === bs.month && today.day === cell
            const isSelected =
              selectedParts?.year === bs.year &&
              selectedParts?.month === bs.month &&
              selectedParts?.day === cell
            const holiday = holidays.find(
              (item) => item.month === bs.month && item.date === cell
            )
            const baseClass = cn(
              "flex aspect-square w-full items-center justify-center rounded-md text-sm font-medium select-none transition-colors cursor-pointer"
            )
            const stateClass = dark
              ? isToday
                ? "bg-sidebar-primary text-sidebar-primary-foreground font-semibold"
                : isSelected
                ? "bg-sidebar-primary/20 text-sidebar-foreground font-semibold"
                : holiday
                ? "bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25"
                : "text-sidebar-foreground/80 hover:bg-white/[0.06]"
              : isToday
              ? "bg-primary/90 text-primary-foreground font-semibold"
              : isSelected
              ? "bg-primary/20 text-foreground font-semibold"
              : holiday
              ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-400"
              : "text-foreground/80 hover:bg-muted/60"

            const dateSelection = createBsSelection(bs.year, bs.month, cell)

            return (
              <button
                key={cell}
                type="button"
                className={`${baseClass} ${stateClass}`}
                aria-label={`BS date ${cell}`}
                onClick={() => onDateSelect?.(dateSelection)}
              >
                {toNepaliDigits(cell)}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
