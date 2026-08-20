"use client"

import * as React from "react"
import { useRightSidebar } from "@/hooks/useRightSidebar"
import { SidebarContent } from "@/components/ui/sidebar"
import { AdCalendar } from "@/components/ad-calendar"
import { NepaliBSCalendar } from "@/components/nepali-bs-calendar"
import { getInitialCalendarSelection, type CalendarSelection } from "@/lib/calendar-sync"

export function SidebarRight({ ...props }: React.ComponentProps<'div'>) {
  const { isOpen } = useRightSidebar()
  const [selection, setSelection] = React.useState<CalendarSelection>(() => getInitialCalendarSelection())

  return (
    // On large screens we render a sliding fixed panel that occupies the right whitespace.
    // On smaller screens the provider's Sheet UI can be used (not implemented here).
    <div
      aria-hidden={!isOpen}
      className={
        `fixed inset-y-0 right-0 z-30 hidden w-80 max-w-[85vw] lg:block transform transition-transform duration-300 ease-in-out ` +
        (isOpen ? 'translate-x-0' : 'translate-x-full')
      }
      {...props}
    >
      <div className="flex h-full flex-col overflow-hidden border-l border-line/70 bg-paper text-foreground shadow-2xl backdrop-blur-xl">
        <SidebarContent className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <div className="space-y-4">
            <section className="w-full rounded-2xl border border-line/70 bg-surface p-3 shadow-sm">
              <p className="mb-2 border-b border-line/70 pb-2 text-center font-mono text-[0.625rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                AD Calendar
              </p>
              <AdCalendar variant="light" key={selection.ad} selectedDate={selection.ad} onDateSelect={setSelection} />
            </section>

            <section className="w-full rounded-2xl border border-line/70 bg-surface p-3 shadow-sm">
              <p className="mb-2 border-b border-line/70 pb-2 text-center font-mono text-[0.625rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                BS Calendar
              </p>
              <NepaliBSCalendar variant="light" key={selection.bs} selectedDate={selection.bs} onDateSelect={setSelection} />
            </section>
          </div>
        </SidebarContent>
      </div>
    </div>
  )
}
