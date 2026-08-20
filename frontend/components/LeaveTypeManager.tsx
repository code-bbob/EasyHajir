'use client';

import { useCallback, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Plus, Trash2 } from 'lucide-react';

export type LeaveType = {
  id: number;
  name: string;
  code: string;
  description?: string;
  default_days: number;
  is_paid: boolean;
  max_consecutive_days?: number | null;
  active: boolean;
};

export function LeaveTypeManager({
  leaveTypes,
  onUpdate,
}: {
  leaveTypes: LeaveType[];
  onUpdate: () => void;
}) {
  const [typeForm, setTypeForm] = useState({
    name: '',
    code: '',
    description: '',
    default_days: 10,
    is_paid: true,
    max_consecutive_days: '',
    active: true,
  });
  const [typeError, setTypeError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const saveLeaveType = async (e: React.FormEvent) => {
    e.preventDefault();
    setTypeError(null);
    setSaving(true);
    try {
      await apiClient.leave.createType({
        name: typeForm.name,
        code: typeForm.code,
        description: typeForm.description,
        default_days: Number(typeForm.default_days),
        is_paid: typeForm.is_paid,
        max_consecutive_days: typeForm.max_consecutive_days ? Number(typeForm.max_consecutive_days) : null,
        active: typeForm.active,
      });
      setTypeForm({ name: '', code: '', description: '', default_days: 10, is_paid: true, max_consecutive_days: '', active: true });
      onUpdate();
    } catch (err: any) {
      const detail = err?.response?.data?.error || err?.message || 'Failed to save leave type';
      setTypeError(typeof detail === 'string' ? detail : JSON.stringify(detail));
    } finally {
      setSaving(false);
    }
  };

  const deleteLeaveType = async (id: number) => {
    if (!window.confirm('Delete this leave type?')) return;
    await apiClient.leave.deleteType(id);
    onUpdate();
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Add Leave Type</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={saveLeaveType} className="space-y-4">
            {typeError && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-500/10 dark:text-red-400">
                {typeError}
              </div>
            )}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Name *</label>
                <input
                  required
                  value={typeForm.name}
                  onChange={(e) => setTypeForm({ ...typeForm, name: e.target.value })}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Code</label>
                <input
                  value={typeForm.code}
                  onChange={(e) => setTypeForm({ ...typeForm, code: e.target.value })}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Default days / yr</label>
                <input
                  type="number"
                  step="0.5"
                  value={typeForm.default_days}
                  onChange={(e) => setTypeForm({ ...typeForm, default_days: Number(e.target.value) })}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Max consecutive</label>
                <input
                  type="number"
                  step="0.5"
                  value={typeForm.max_consecutive_days}
                  onChange={(e) => setTypeForm({ ...typeForm, max_consecutive_days: e.target.value })}
                  placeholder="Unlimited"
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Paid</label>
                <div className="flex items-center gap-3 h-9">
                  <label className="flex items-center gap-1.5 text-sm">
                    <input
                      type="checkbox"
                      checked={typeForm.is_paid}
                      onChange={(e) => setTypeForm({ ...typeForm, is_paid: e.target.checked })}
                    />
                    Yes
                  </label>
                  <label className="flex items-center gap-1.5 text-sm">
                    <input
                      type="checkbox"
                      checked={typeForm.active}
                      onChange={(e) => setTypeForm({ ...typeForm, active: e.target.checked })}
                    />
                    Active
                  </label>
                </div>
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Description</label>
              <textarea
                rows={2}
                value={typeForm.description}
                onChange={(e) => setTypeForm({ ...typeForm, description: e.target.value })}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              />
            </div>
            <Button type="submit" disabled={saving}>
              <Plus className="size-4" /> {saving ? 'Saving...' : 'Add Leave Type'}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Leave Types</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            {leaveTypes.length === 0 && <p className="text-sm text-muted-foreground">No leave types yet.</p>}
            {leaveTypes.map((t) => (
              <div
                key={t.id}
                className="flex items-center justify-between rounded-lg border border-border px-4 py-3"
              >
                <div>
                  <p className="font-medium">
                    {t.name}
                    {t.code && <span className="ml-2 font-mono text-xs text-muted-foreground">{t.code}</span>}
                    {!t.active && <Badge variant="secondary" className="ml-2">inactive</Badge>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t.default_days} days / yr{t.max_consecutive_days ? ` · max ${t.max_consecutive_days} consecutive` : ''} ·{' '}
                    {t.is_paid ? 'paid' : 'unpaid'}
                  </p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => deleteLeaveType(t.id)}>
                  <Trash2 className="size-4 text-red-500" />
                </Button>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
