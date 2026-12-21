'use client';

import { useState } from 'react';
import { History, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { CalendarToggle, npr } from '@/components/ledger';
import { cn } from '@/lib/utils';
import { useDemo } from './context';
import { BRANCHES, DEMO_DAY, DEPTS, dateIn, dayDate, employeeById, employeeLedger, dueFor } from './data';

export function TransactionsModule() {
  const { staff, txns, setTxns, holidays, weeklyOff, leaves, focusEmployee, toast } = useDemo();
  const [employeeId, setEmployeeId] = useState<number | ''>(focusEmployee ?? '');
  const [cal, setCal] = useState<'ad' | 'bs'>('ad');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ employeeId: focusEmployee ?? staff[0]?.id ?? 1, amount: '', desc: 'Salary paid by bank transfer' });

  const people = employeeId === '' ? staff : staff.filter((e) => e.id === employeeId);
  const rows = people
    .flatMap((e) => employeeLedger(e, txns, holidays, weeklyOff, leaves))
    .sort((a, b) => b.day - a.day || b.id - a.id);
  const single = employeeId !== '' ? employeeById(employeeId) : null;
  const due = single ? dueFor(single, txns, holidays, weeklyOff, leaves) : null;

  const record = () => {
    const amount = Math.abs(Number(form.amount));
    if (!amount) return;
    setTxns((all) => [...all, { id: Date.now(), employeeId: form.employeeId, day: DEMO_DAY, amount: -amount, desc: form.desc || 'Payment', kind: 'payment' }]);
    setOpen(false);
    toast(`Recorded ${npr(amount)} paid to ${employeeById(form.employeeId).name}. Their balance due went down by the same amount.`);
    setForm((f) => ({ ...f, amount: '' }));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col items-start justify-between gap-4 @2xl:flex-row @2xl:items-center">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">Transactions</h1>
          <p className="mt-1 text-sm text-muted-foreground">Salary postings, daily pay and payments, newest first.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" className="rounded-full"><History className="mr-1.5 h-4 w-4" /> This month</Button>
        </div>
      </div>

      <div className="grid gap-4 @3xl:grid-cols-[1fr_280px]">
        <Card className="border-border/50 shadow-sm">
          <CardContent className="flex flex-wrap items-end gap-3 pt-2">
            <div className="min-w-[140px] flex-1">
              <p className="mb-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">Start date</p>
              <div className="flex h-10 items-center rounded-lg border border-input bg-muted/40 px-3 font-mono text-sm">{dateIn(dayDate(1), cal)}</div>
            </div>
            <div className="min-w-[140px] flex-1">
              <p className="mb-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">End date</p>
              <div className="flex h-10 items-center rounded-lg border border-input bg-muted/40 px-3 font-mono text-sm">{dateIn(dayDate(DEMO_DAY), cal)}</div>
            </div>
            <CalendarToggle value={cal} onChange={setCal} />
          </CardContent>
        </Card>
        <Card className="border-border/50 shadow-sm">
          <CardContent className="pt-2">
            <p className="mb-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">Employee</p>
            <select
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value === '' ? '' : Number(e.target.value))}
              className="h-10 w-full rounded-lg border border-input bg-muted/40 px-3 text-sm"
            >
              <option value="">All employees</option>
              {staff.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </CardContent>
        </Card>
      </div>

      <Card className="border-border/50 shadow-sm">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-border/60">
          <div>
            <CardTitle>{single ? `${single.name}'s ledger` : 'Transactions'}</CardTitle>
            <CardDescription>
              {rows.length} transactions in the selected range
              {due !== null && <> · balance due <span className={cn('font-mono', due >= 0 ? 'text-present' : 'text-absent')}>{npr(due, { decimals: true })}</span></>}
            </CardDescription>
          </div>
          <Button className="rounded-full" onClick={() => { setForm((f) => ({ ...f, employeeId: single?.id ?? f.employeeId })); setOpen(true); }}>
            <Plus className="mr-1.5 h-4 w-4" /> New Transaction
          </Button>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0 px-2">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Employee</TableHead>
                <TableHead className="hidden @4xl:table-cell">Branch</TableHead>
                <TableHead className="hidden @4xl:table-cell">Department</TableHead>
                <TableHead>Description</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                {single && <TableHead className="text-right">Balance</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((t) => {
                const e = employeeById(t.employeeId);
                return (
                  <TableRow key={t.id}>
                    <TableCell className="whitespace-nowrap font-mono text-sm">{t.day ? dateIn(dayDate(t.day), cal) : 'Opening'}</TableCell>
                    <TableCell>
                      <p className="font-medium">{e.name}</p>
                      <p className="text-xs text-muted-foreground">{e.code}</p>
                    </TableCell>
                    <TableCell className="hidden @4xl:table-cell">{BRANCHES[e.branch]}</TableCell>
                    <TableCell className="hidden @4xl:table-cell">{DEPTS[e.dept]}</TableCell>
                    <TableCell className="max-w-[320px] whitespace-normal text-sm">{t.desc}</TableCell>
                    <TableCell className={cn('whitespace-nowrap text-right font-mono', t.amount >= 0 ? 'text-present' : 'text-absent')}>
                      {npr(t.amount, { decimals: true })}
                    </TableCell>
                    {single && <TableCell className="whitespace-nowrap text-right font-mono">{npr(t.balance, { decimals: true })}</TableCell>}
                  </TableRow>
                );
              })}
              {rows.length === 0 && (
                <TableRow><TableCell colSpan={7} className="py-12 text-center text-muted-foreground">No transactions yet.</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md rounded-xl border-line bg-card">
          <DialogHeader>
            <DialogTitle className="font-heading text-xl">Record a payment</DialogTitle>
            <DialogDescription>Money paid out to an employee. It lowers their balance due.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <select className="h-9 w-full rounded-[7px] border border-line bg-card px-3 text-sm" value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: Number(e.target.value) })}>
              {staff.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
            <input inputMode="numeric" placeholder="Amount, e.g. 20000" className="h-9 w-full rounded-[7px] border border-line bg-card px-3 font-mono text-sm"
              value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value.replace(/[^\d.]/g, '') })} />
            <input className="h-9 w-full rounded-[7px] border border-line bg-card px-3 text-sm" value={form.desc} onChange={(e) => setForm({ ...form, desc: e.target.value })} />
          </div>
          <DialogFooter>
            <Button variant="outline" className="rounded-[7px]" onClick={() => setOpen(false)}>Cancel</Button>
            <Button className="rounded-[7px] bg-ink text-card hover:bg-ink/90" onClick={record} disabled={!Number(form.amount)}>Save payment</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
