"use client";

import * as React from "react";
import { Calendar } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { DatePreset } from "@/server/validation/dashboard";

const PRESET_OPTIONS: Array<{ value: DatePreset; label: string }> = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "custom", label: "Custom" },
];

interface DateRangeFilterProps {
  preset: DatePreset;
  from: string;
  to: string;
  loading?: boolean;
  onSelectPreset: (preset: DatePreset) => void;
  onApplyCustomRange: (from: string, to: string) => void;
}

export function DateRangeFilter({
  preset,
  from,
  to,
  loading = false,
  onSelectPreset,
  onApplyCustomRange,
}: DateRangeFilterProps) {
  const [draftFrom, setDraftFrom] = React.useState(from);
  const [draftTo, setDraftTo] = React.useState(to);
  const [rangeError, setRangeError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setDraftFrom(from);
    setDraftTo(to);
  }, [from, to]);

  function handleCustomSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!draftFrom || !draftTo) {
      setRangeError("Select both start and end dates.");
      return;
    }
    if (draftFrom > draftTo) {
      setRangeError("Start date must be on or before end date.");
      return;
    }
    setRangeError(null);
    onApplyCustomRange(draftFrom, draftTo);
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
          <Calendar className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          Period:
        </span>
        <div
          className="inline-flex flex-wrap rounded border border-slate-200 bg-white p-0.5"
          role="group"
          aria-label="Date range presets"
        >
          {PRESET_OPTIONS.map((option) => {
            const active = preset === option.value;
            return (
              <button
                key={option.value}
                type="button"
                disabled={loading}
                onClick={() => {
                  setRangeError(null);
                  onSelectPreset(option.value);
                }}
                className={cn(
                  "rounded-sm px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700",
                  active
                    ? "bg-blue-700 text-white"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      {preset === "custom" && (
        <form
          onSubmit={handleCustomSubmit}
          className="flex flex-wrap items-center gap-2 rounded border border-slate-200 bg-white px-3 py-2"
        >
          <label htmlFor="dash-from" className="text-xs font-medium text-slate-600">
            From
          </label>
          <Input
            id="dash-from"
            type="date"
            className="h-8 w-auto text-xs"
            value={draftFrom}
            onChange={(e) => setDraftFrom(e.target.value)}
            required
          />
          <label htmlFor="dash-to" className="text-xs font-medium text-slate-600">
            To
          </label>
          <Input
            id="dash-to"
            type="date"
            className="h-8 w-auto text-xs"
            value={draftTo}
            onChange={(e) => setDraftTo(e.target.value)}
            required
          />
          <Button type="submit" size="sm" loading={loading}>
            Apply Range
          </Button>
          {rangeError && (
            <span className="text-xs text-red-700" role="alert">
              {rangeError}
            </span>
          )}
        </form>
      )}
    </div>
  );
}
