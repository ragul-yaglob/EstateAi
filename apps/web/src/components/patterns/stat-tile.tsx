import { LucideIcon } from "lucide-react";

interface StatTileProps {
  label: string;
  value: string;
  subtext?: string;
  icon: LucideIcon;
}

export function StatTile({ label, value, subtext, icon: Icon }: StatTileProps) {
  return (
    <div className="rounded-md border border-slate-200 bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
          {label}
        </span>
        <Icon className="h-4 w-4 text-slate-400" aria-hidden="true" />
      </div>
      <div className="mt-2 font-mono text-lg font-semibold text-slate-900 tabular-nums">
        {value}
      </div>
      {subtext && <p className="mt-1 text-xs text-slate-500">{subtext}</p>}
    </div>
  );
}
