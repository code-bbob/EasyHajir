'use client';

import { useEffect, useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { apiClient, type ManualPunchItem } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface ManualPunchLogProps {
  /** AD YYYY-MM-DD; the range starts on this day. */
  initialDate: string;
  dateFormat: 'ad' | 'bs';
  /** Called after a punch is deleted so the page can refetch attendance. */
  onChanged: () => void;
  /**
   * 'dialog' (default): date range + search. 'day': a panel for one day on the
   * attendance page, hidden when that day has no manual punches.
   */
  variant?: 'dialog' | 'day';
  /** Change to reload the list (e.g. after new punches were entered). */
  refreshKey?: number;
}

const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

/** Lists manually entered punches for a date range and lets an admin delete wrong ones. */
export function ManualPunchLog({ initialDate, dateFormat, onChanged, variant = 'dialog', refreshKey = 0 }: ManualPunchLogProps) {
  const [startDate, setStartDate] = useState(initialDate);
  const [endDate, setEndDate] = useState(initialDate);
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<ManualPunchItem[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Pending confirmation / in-flight action, keyed 'id:<event id>' or 'batch:<batch id>'.
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- show the spinner while the range loads
    setLoading(true);
    apiClient.attendance
      .listManualPunches({ startDate, endDate })
      .then((res) => {
        if (cancelled) return;
        setItems(res.results);
        setTruncated(res.truncated);
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load manual punches');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [startDate, endDate, refreshKey]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.employee.name.toLowerCase().includes(q) ||
        (item.employee.employee_code || '').toLowerCase().includes(q) ||
        item.note.toLowerCase().includes(q),
    );
  }, [items, search]);

  // How many loaded punches belong to each bulk batch.
  const batchSizes = useMemo(() => {
    const sizes = new Map<string, number>();
    for (const item of items) if (item.batch) sizes.set(item.batch, (sizes.get(item.batch) ?? 0) + 1);
    return sizes;
  }, [items]);

  const run = async (key: string, action: () => Promise<unknown>, keep: (item: ManualPunchItem) => boolean) => {
    setBusyKey(key);
    try {
      await action();
      setItems((prev) => prev.filter(keep));
      setConfirmKey(null);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to undo');
    } finally {
      setBusyKey(null);
    }
  };

  const remove = (id: number) =>
    run(`id:${id}`, () => apiClient.attendance.deleteManualPunch(id), (item) => item.id !== id);

  const undoBatch = (batch: string) =>
    run(`batch:${batch}`, () => apiClient.attendance.undoManualPunches({ batch }), (item) => item.batch !== batch);

  const showDate = (item: ManualPunchItem) => (dateFormat === 'bs' && item.date_bs ? item.date_bs : item.date_ad);

  const isDay = variant === 'day';
  // The day panel only appears when that day has manual punches.
  if (isDay && items.length === 0 && !error) return null;

  return (
    <div className={isDay ? 'space-y-3 rounded-xl border bg-card p-4' : 'space-y-3 py-2'}>
      {isDay && (
        <div>
          <h3 className="font-medium">
            Manual punches on this day <span className="text-muted-foreground">({items.length})</span>
          </h3>
          <p className="text-xs text-muted-foreground">
            Entered by hand, not from the device. Delete any that are wrong; the day&apos;s attendance and pay are
            recalculated.
          </p>
        </div>
      )}
      {!isDay && (
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-muted-foreground">
          From
          <Input type="date" value={startDate} max={endDate} onChange={(e) => setStartDate(e.target.value)} />
        </label>
        <label className="text-xs text-muted-foreground">
          To
          <Input type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} />
        </label>
      </div>
      )}
      {(!isDay || items.length > 8) && (
        <Input placeholder="Search employee or reason" value={search} onChange={(e) => setSearch(e.target.value)} />
      )}

      {error && <div className="rounded-lg border border-red-300 bg-red-50 p-2 text-sm text-red-700">{error}</div>}

      <div className="max-h-80 overflow-y-auto rounded-lg border">
        {loading && items.length === 0 ? (
          <p className="p-3 text-sm text-muted-foreground">Loading…</p>
        ) : filtered.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">No manual punches in this period.</p>
        ) : (
          filtered.map((item) => {
            const idKey = `id:${item.id}`;
            const batchKey = item.batch ? `batch:${item.batch}` : null;
            const batchSize = item.batch ? batchSizes.get(item.batch) ?? 0 : 0;
            const confirming = confirmKey === idKey || (batchKey !== null && confirmKey === batchKey);
            const busy = busyKey === idKey || (batchKey !== null && busyKey === batchKey);
            return (
              <div key={item.id} className="flex items-center gap-3 border-b px-3 py-2 text-sm last:border-b-0">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">
                    {item.employee.name}
                    <span className="ml-2 font-normal text-muted-foreground">{item.event_label}</span>
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    {showDate(item)} {timeOf(item.event_time)}
                    {item.note && ` · ${item.note}`}
                    {item.posted_by && ` · by ${item.posted_by}`}
                  </div>
                  {batchKey && batchSize > 1 && !confirming && (
                    <button
                      type="button"
                      className="text-xs text-red-600 hover:underline"
                      onClick={() => setConfirmKey(batchKey)}
                    >
                      Undo whole batch ({batchSize} punches entered together)
                    </button>
                  )}
                </div>
                {confirming ? (
                  <div className="flex shrink-0 gap-1">
                    <Button size="sm" variant="outline" onClick={() => setConfirmKey(null)} disabled={busy}>
                      Keep
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busy}
                      onClick={() => (confirmKey === batchKey ? undoBatch(item.batch!) : remove(item.id))}
                    >
                      {busy ? 'Undoing…' : confirmKey === batchKey ? `Undo ${batchSize}` : 'Delete'}
                    </Button>
                  </div>
                ) : (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete ${item.event_label} for ${item.employee.name}`}
                    onClick={() => setConfirmKey(idKey)}
                  >
                    <Trash2 className="h-4 w-4 text-red-600" />
                  </Button>
                )}
              </div>
            );
          })
        )}
      </div>
      {!isDay && (
        <p className="text-xs text-muted-foreground">
          {truncated && 'Showing the most recent 500; narrow the dates to see older ones. '}
          Deleting a punch recalculates that day&apos;s attendance and any auto-posted daily pay. Device punches
          can&apos;t be deleted here.
        </p>
      )}
    </div>
  );
}
