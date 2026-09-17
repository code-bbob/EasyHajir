'use client';

import { useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { adToBS, formatBSDate } from '@/lib/date-utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

interface TransactionFormDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (result?: { employee?: { id?: number; name?: string; employee_code?: string; due?: number | null } }) => void;
  employees: { id: number; name: string; employee_code: string }[];
  dateFormat: 'ad' | 'bs';
  defaultEmployeeId?: number | null;
}

const TRANSACTION_TYPES = [
  { value: 'payment', label: 'Payment (reduces due)', defaultDesc: 'Salary paid' },
  { value: 'earning', label: 'Earning / adjustment (increases due)', defaultDesc: 'Bonus' },
];

export function TransactionFormDialog({
  isOpen,
  onClose,
  onSuccess,
  employees,
  dateFormat,
  defaultEmployeeId,
}: TransactionFormDialogProps) {
  const [employeeId, setEmployeeId] = useState<string>(() => (defaultEmployeeId ? String(defaultEmployeeId) : ''));
  const [type, setType] = useState<'payment' | 'earning'>('payment');
  const [amount, setAmount] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [date, setDate] = useState<string>(() => {
    const now = new Date();
    if (dateFormat === 'bs') {
      const bs = adToBS(now);
      return formatBSDate(bs.year, bs.month, bs.day);
    }
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const employeeIdNum = Number(employeeId);
      if (!employeeIdNum) {
        throw new Error('Please select an employee');
      }
      const amountNum = Number(amount);
      if (!Number.isFinite(amountNum) || amountNum <= 0) {
        throw new Error('Enter a positive amount');
      }
      if (!date.trim()) {
        throw new Error('Date is required');
      }
      const signedAmount = type === 'payment' ? -amountNum : amountNum;
      const created = await apiClient.transactions.create({
        employee_id: employeeIdNum,
        amount: signedAmount,
        date: date.trim(),
        date_format: dateFormat,
        desc: description.trim() || (type === 'payment' ? 'Payment' : 'Earning'),
      });
      onSuccess?.(created);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to post transaction');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-lg overflow-y-auto max-h-[90vh]">
        <DialogHeader>
          <DialogTitle>Post Transaction</DialogTitle>
          <DialogDescription>
            Manually record a payment (e.g. salary paid, advance paid) or an earning/adjustment for an employee.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <div className="my-4 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 py-2">
          <div>
            <label className="text-sm font-medium">Employee</label>
            <select
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              className="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              required
              disabled={Boolean(defaultEmployeeId) || loading}
            >
              <option value="">Select employee</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name} ({emp.employee_code || emp.id})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-sm font-medium">Type</label>
            <select
              value={type}
              onChange={(e) => {
                setType(e.target.value as 'payment' | 'earning');
                if (!description.trim()) {
                  const option = TRANSACTION_TYPES.find((t) => t.value === e.target.value);
                  setDescription(option ? option.defaultDesc : '');
                }
              }}
              className="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              required
            >
              {TRANSACTION_TYPES.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-sm font-medium">Amount</label>
            <Input
              type="number"
              min="0.01"
              step="0.01"
              placeholder="e.g. 5000"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
          </div>

          <div>
            <label className="text-sm font-medium">Description</label>
            <Input
              type="text"
              placeholder={type === 'payment' ? 'Salary paid, advance paid, ...' : 'Bonus, adjustment, ...'}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div>
            <label className="text-sm font-medium">Date ({dateFormat === 'bs' ? 'BS' : 'AD'})</label>
            <Input
              type={dateFormat === 'ad' ? 'date' : 'text'}
              placeholder={dateFormat === 'bs' ? 'YYYY-MM-DD (BS)' : 'YYYY-MM-DD'}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={loading}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? 'Posting...' : 'Post Transaction'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
