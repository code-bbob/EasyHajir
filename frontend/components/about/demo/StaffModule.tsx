'use client';

import { useState } from 'react';
import { ArrowRight, Building2, Pencil, Search, Users, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PersonAvatar, Pill, npr } from '@/components/ledger';
import { cn } from '@/lib/utils';
import { useDemo } from './context';
import { BRANCHES, DEMO_TODAY, DEPTS, LEAVE_TYPES, attendanceFor, dueFor, employeeById, fmtTime, usedLeave } from './data';

export function StaffModule() {
  const { staff, branch, dept, txns, holidays, weeklyOff, leaves, focusEmployee, go } = useDemo();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<number | null>(focusEmployee);

  const q = search.trim().toLowerCase();
  const rows = staff.filter((e) => !q || e.name.toLowerCase().includes(q) || String(e.code).includes(q) || BRANCHES[e.branch].toLowerCase().includes(q));
  const profile = selected ? employeeById(selected) : null;
  const today = profile ? attendanceFor(profile, DEMO_TODAY, holidays, weeklyOff, leaves) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 @3xl:flex-row @3xl:items-end">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-foreground">Manage staff with precision.</h1>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">
            Browse, inspect, and jump into employee profiles using the branch and department selections from the sidebar.
          </p>
          <div className="mt-2 flex gap-2">
            <span className="rounded-full border border-border px-2.5 py-0.5 text-xs font-medium">{branch ? BRANCHES[branch] : 'All branches'}</span>
            <span className="rounded-full border border-border px-2.5 py-0.5 text-xs font-medium">{dept ? DEPTS[dept] : 'All departments'}</span>
          </div>
        </div>
        <Button variant="outline" className="rounded-full" onClick={() => go('settings')}>Open settings</Button>
      </div>

      <div className="grid gap-4 @2xl:grid-cols-3">
        {[
          { label: 'Filtered staff', value: String(staff.length), hint: 'Matches current sidebar selection', Icon: Users },
          { label: 'Admins', value: String(staff.filter((e) => e.isAdmin).length), hint: 'Staff with elevated access', Icon: Pencil },
          { label: 'Branches', value: String(new Set(staff.map((e) => e.branch)).size), hint: 'With staff in this view', Icon: Building2 },
        ].map(({ label, value, hint, Icon }) => (
          <Card key={label} className="border-border/50 shadow-sm">
            <CardContent className="pt-1">
              <div className="flex items-start justify-between">
                <p className="font-heading text-sm font-semibold text-muted-foreground">{label}</p>
                <Icon className="h-4 w-4 text-muted-foreground" />
              </div>
              <p className="mt-3 text-3xl font-semibold">{value}</p>
              <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {profile && today && (
        <Card className="border-ochre/40 shadow-sm animate-in fade-in">
          <CardContent className="pt-1">
            <div className="flex flex-wrap items-start gap-4">
              <PersonAvatar name={profile.name} id={profile.id} size={52} />
              <div className="min-w-0 flex-1">
                <p className="font-heading text-xl font-semibold text-ink">{profile.name}</p>
                <p className="text-sm text-muted">{profile.role} · {DEPTS[profile.dept]} · {BRANCHES[profile.branch]} · <span className="font-mono">#{profile.code}</span></p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Pill tone={today.status === 'absent' ? 'absent' : today.status === 'leave' ? 'ochre' : 'present'}>
                    {today.status === 'absent' ? 'Absent today' : today.status === 'leave' ? today.note : `In at ${fmtTime(today.checkIn)}`}
                  </Pill>
                  <Pill>{profile.salaryType === 'hourly' ? `${npr(profile.hourlyRate)}/hr` : `${npr(profile.monthlySalary)}/mo`}</Pill>
                  <Pill tone="present">Due {npr(dueFor(profile, txns, holidays, weeklyOff, leaves))}</Pill>
                  <Pill>Annual leave left {LEAVE_TYPES.annual.quota - usedLeave(profile, 'annual', leaves, holidays, weeklyOff)}</Pill>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <button onClick={() => go('payroll', { employee: profile.id })} className="inline-flex items-center gap-1 font-mono text-[0.6875rem] text-ochre hover:underline">
                  Pay breakdown <ArrowRight className="size-3" />
                </button>
                <button onClick={() => go('transactions', { employee: profile.id })} className="inline-flex items-center gap-1 font-mono text-[0.6875rem] text-ochre hover:underline">
                  Ledger <ArrowRight className="size-3" />
                </button>
              </div>
              <button onClick={() => setSelected(null)} className="text-muted hover:text-ink" aria-label="Close profile"><X className="size-4" /></button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="border-border/50 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-4 pb-4">
          <div>
            <p className="font-heading text-lg font-semibold">Employees</p>
            <p className="text-sm text-muted-foreground">Click any row to open the profile.</p>
          </div>
          <label className="relative w-full @2xl:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name, code, branch"
              className="h-9 w-full rounded-full border border-border bg-background pl-9 pr-3 text-sm" />
          </label>
        </div>
        <CardContent className="overflow-x-auto px-2">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/60">
                <TableHead>Employee</TableHead>
                <TableHead>Code</TableHead>
                <TableHead className="hidden @3xl:table-cell">Branch</TableHead>
                <TableHead className="hidden @3xl:table-cell">Department</TableHead>
                <TableHead className="text-right">Due</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((e) => (
                <TableRow key={e.id} onClick={() => setSelected(e.id)} className={cn('cursor-pointer', selected === e.id && 'bg-ochre-soft/50')}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <span className="flex size-9 items-center justify-center rounded-full bg-muted text-sm font-semibold">{e.name[0]}</span>
                      <div>
                        <p className="font-medium">{e.name}</p>
                        <p className="text-xs text-muted-foreground">{e.isAdmin ? 'Administrator' : 'Staff member'}</p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>{e.code}</TableCell>
                  <TableCell className="hidden @3xl:table-cell">{BRANCHES[e.branch]}</TableCell>
                  <TableCell className="hidden @3xl:table-cell">{DEPTS[e.dept]}</TableCell>
                  <TableCell className="text-right font-medium">NPR {dueFor(e, txns, holidays, weeklyOff, leaves).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</TableCell>
                  <TableCell className="text-right">
                    <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium">View</span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
