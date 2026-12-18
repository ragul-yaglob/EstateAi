"use client";

import * as React from "react";
import { BarChart3 } from "lucide-react";

export interface TimeSeriesPoint {
  date: string;
  primary: number;
  secondary?: number;
}

interface TimeSeriesChartProps {
  data: TimeSeriesPoint[];
  primaryLabel: string;
  secondaryLabel?: string;
  primaryColor?: string;
  secondaryColor?: string;
  emptyMessage?: string;
}

export function TimeSeriesChart({
  data,
  primaryLabel,
  secondaryLabel,
  primaryColor = "#1d4ed8",
  secondaryColor = "#047857",
  emptyMessage = "No activity recorded in the selected date range.",
}: TimeSeriesChartProps) {
  const [hoverIdx, setHoverIdx] = React.useState<number | null>(null);

  const totalSum = data.reduce((acc, pt) => acc + pt.primary + (pt.secondary ?? 0), 0);
  if (data.length === 0 || totalSum === 0) {
    return (
      <div className="flex h-48 flex-col items-center justify-center rounded border border-dashed border-slate-200 bg-slate-50/50 px-4 text-center">
        <BarChart3 className="h-5 w-5 text-slate-400" aria-hidden="true" />
        <p className="mt-2 text-xs font-medium text-slate-700">{emptyMessage}</p>
        <p className="mt-0.5 text-[11px] text-slate-500">
          Metrics populate automatically as records are created.
        </p>
      </div>
    );
  }

  const width = 640;
  const height = 200;
  const padLeft = 36;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxVal = Math.max(
    1,
    ...data.map((d) => Math.max(d.primary, d.secondary ?? 0))
  );
  const yMax = Math.ceil(maxVal * 1.15);

  const xAt = (idx: number) =>
    data.length === 1 ? padLeft + plotW / 2 : padLeft + (idx / (data.length - 1)) * plotW;
  const yAt = (val: number) => padTop + plotH - (val / yMax) * plotH;

  const buildPath = (vals: number[]) =>
    vals.map((v, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).join(" ");

  const primaryPath = buildPath(data.map((d) => d.primary));
  const secondaryPath =
    secondaryLabel !== undefined ? buildPath(data.map((d) => d.secondary ?? 0)) : null;

  const yTicks = [0, Math.round(yMax / 2), yMax];
  const xIndices =
    data.length <= 2
      ? data.map((_, i) => i)
      : [0, Math.floor((data.length - 1) / 2), data.length - 1];

  const activePoint = hoverIdx !== null ? data[hoverIdx] : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5 text-slate-700">
            <span
              className="inline-block h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: primaryColor }}
            />
            {primaryLabel}
          </span>
          {secondaryLabel && (
            <span className="inline-flex items-center gap-1.5 text-slate-700">
              <span
                className="inline-block h-2.5 w-2.5 rounded-sm"
                style={{ backgroundColor: secondaryColor }}
              />
              {secondaryLabel}
            </span>
          )}
        </div>
        {activePoint ? (
          <div className="font-mono text-[11px] text-slate-700 tabular-nums">
            {activePoint.date}: {primaryLabel} {activePoint.primary}
            {secondaryLabel !== undefined ? ` · ${secondaryLabel} ${activePoint.secondary ?? 0}` : ""}
          </div>
        ) : (
          <div className="font-mono text-[11px] text-slate-400">Hover chart for daily values</div>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-48 w-full overflow-visible"
        role="img"
        aria-label={`${primaryLabel} trend chart`}
        onMouseLeave={() => setHoverIdx(null)}
      >
        {yTicks.map((tick) => {
          const y = yAt(tick);
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="#e2e8f0"
                strokeDasharray="3 3"
              />
              <text
                x={padLeft - 6}
                y={y + 3}
                textAnchor="end"
                className="fill-slate-400 font-mono text-[10px]"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {xIndices.map((idx) => (
          <text
            key={idx}
            x={xAt(idx)}
            y={height - 6}
            textAnchor={idx === 0 ? "start" : idx === data.length - 1 ? "end" : "middle"}
            className="fill-slate-400 font-mono text-[10px]"
          >
            {data[idx].date.slice(5)}
          </text>
        ))}

        <path d={primaryPath} fill="none" stroke={primaryColor} strokeWidth="2" />
        {secondaryPath && (
          <path d={secondaryPath} fill="none" stroke={secondaryColor} strokeWidth="2" />
        )}

        {hoverIdx !== null && (
          <line
            x1={xAt(hoverIdx)}
            y1={padTop}
            x2={xAt(hoverIdx)}
            y2={padTop + plotH}
            stroke="#94a3b8"
            strokeWidth="1"
          />
        )}

        {data.map((pt, idx) => (
          <g key={pt.date}>
            <circle
              cx={xAt(idx)}
              cy={yAt(pt.primary)}
              r={hoverIdx === idx ? 4 : 2}
              fill={primaryColor}
            />
            {secondaryLabel !== undefined && (
              <circle
                cx={xAt(idx)}
                cy={yAt(pt.secondary ?? 0)}
                r={hoverIdx === idx ? 4 : 2}
                fill={secondaryColor}
              />
            )}
            <rect
              x={xAt(idx) - Math.max(8, plotW / Math.max(1, data.length) / 2)}
              y={padTop}
              width={Math.max(16, plotW / Math.max(1, data.length))}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(idx)}
            >
              <title>{`${pt.date}: ${pt.primary}`}</title>
            </rect>
          </g>
        ))}
      </svg>
    </div>
  );
}
