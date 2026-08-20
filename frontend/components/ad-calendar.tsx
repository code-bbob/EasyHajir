"use client"

import * as React from "react"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { createAdSelection, parseDateString, type CalendarSelection } from "@/lib/calendar-sync"
import { cn } from "@/lib/utils"

const AD_MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"
]

const AD_WEEK_DAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"]

function createAdMonthGrid(referenceDate: Date) {
  const year = referenceDate.getFullYear()
  const month = referenceDate.getMonth()
  const firstDay = new Date(year, month, 1)
  const firstDayWeekday = firstDay.getDay()
  const daysInMonth = new Date(year, month + 1, 0).getDate()

  const cells = [
    ...Array.from({ length: firstDayWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, index) => index + 1),
  ]

  return {
    year,
    month,
    daysInMonth,
    cells,
  }
}

type AdCalendarProps = {
  selectedDate?: string
  onDateSelect?: (selection: CalendarSelection) => void
  variant?: "light" | "dark"
}

type MonthState = {
  year: number
  month: number
}

export function AdCalendar({ selectedDate, onDateSelect, variant = "light" }: AdCalendarProps) {
  const dark = variant === "dark"
  const today = React.useMemo(() => {
    const d = new Date()
    return { year: d.getFullYear(), month: d.getMonth(), date: d.getDate() }
  }, [])
  const [displayMonth, setDisplayMonth] = React.useState<MonthState>(() => ({
    year: selectedDate ? parseDateString(selectedDate).year : today.year,
    month: selectedDate ? parseDateString(selectedDate).month : today.month,
  }))

  // Sync the displayed month/year whenever the selectedDate prop changes
  // (e.g. switching from BS→AD causes the parent to pass a new AD date string)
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

  const { year, month, cells } = React.useMemo(
    () => createAdMonthGrid(new Date(displayMonth.year, displayMonth.month, 1)),
    [displayMonth]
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

  const selectedParts = React.useMemo(
    () => (selectedDate ? parseDateString(selectedDate) : null),
    [selectedDate]
  )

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
          aria-label="Previous month"
        >
          <ChevronLeftIcon className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={goToCurrentMonth}
          className={cn(
            "text-sm font-semibold text-foreground min-w-fit",
            dark && "text-sidebar-foreground"
          )}
        >
          {AD_MONTH_NAMES[month]} {year}
        </button>
        <button
          type="button"
          onClick={goToNextMonth}
          className={navBtnClass}
          aria-label="Next month"
        >
          <ChevronRightIcon className="size-3.5" />
        </button>
      </div>
      <div className={cn("rounded-xl p-3", dark ? "bg-white/[0.04]" : "bg-background shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]")}>
        <div className="mb-1 grid grid-cols-7 gap-1 text-center">
          {AD_WEEK_DAYS.map((day) => (
            <div
              key={day}
              className={cn(
                "flex h-7 items-center justify-center text-xs font-medium",
                dark
                  ? "w-full text-sidebar-foreground/40"
                  : "w-full text-muted-foreground/70"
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

            const isToday = today.year === year && today.month === month && today.date === cell
            const isSelected =
              selectedParts?.year === year &&
              selectedParts?.month === month &&
              selectedParts?.day === cell

            const baseClass = cn(
              "flex aspect-square w-full items-center justify-center rounded-md text-sm font-medium select-none transition-colors cursor-pointer"
            )
            const stateClass = dark
              ? isToday
                ? "bg-sidebar-primary text-sidebar-primary-foreground font-semibold"
                : isSelected
                ? "bg-sidebar-primary/20 text-sidebar-foreground font-semibold"
                : "text-sidebar-foreground/80 hover:bg-white/[0.06]"
              : isToday
              ? "bg-primary/90 text-primary-foreground font-semibold"
              : isSelected
              ? "bg-primary/20 text-foreground font-semibold"
              : "text-foreground/80 hover:bg-muted/60"

            const dateSelection = createAdSelection(year, month, cell)

            return (
              <button
                key={cell}
                type="button"
                className={`${baseClass} ${stateClass}`}
                aria-label={`AD date ${cell}`}
                onClick={() => onDateSelect?.(dateSelection)}
              >
                {cell}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
