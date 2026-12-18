interface BreakdownRow {
  label: string;
  count: number;
}

interface HorizontalBarListProps {
  rows: BreakdownRow[];
  emptyMessage: string;
  barColorClass?: string;
}

export function HorizontalBarList({
  rows,
  emptyMessage,
  barColorClass = "bg-blue-700",
}: HorizontalBarListProps) {
  const total = rows.reduce((sum, r) => sum + r.count, 0);

  if (rows.length === 0 || total === 0) {
    return (
      <div className="rounded border border-dashed border-slate-200 bg-slate-50/50 px-4 py-8 text-center text-xs text-slate-500">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {rows.map((row) => {
        const pct = Math.round((row.count / total) * 100);
        return (
          <div key={row.label} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">{row.label}</span>
              <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                {row.count} ({pct}%)
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-sm bg-slate-100">
              <div
                className={`h-full ${barColorClass}`}
                style={{ width: `${Math.max(2, pct)}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
