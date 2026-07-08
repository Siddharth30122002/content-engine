import React from "react";
import type { ColorTokens } from "../tokens.js";
import { fontFamily, radius } from "../tokens.js";

/**
 * Minimal, reusable chart primitives. Deliberately spare: no axes, no grid
 * lines, no legends — "use typography more than graphics" from the brief
 * means a chart here communicates ONE magnitude relationship at a glance,
 * with numbers doing the precise communication.
 *
 * These require real numeric data (`values: number[]`) by construction —
 * there is no path that lets a template call these with placeholder/invented
 * numbers, since the current AI-generated slide JSON doesn't carry structured
 * series data. They're ready to wire in once the content schema adds one
 * (e.g. a comparison or timeline slide with real before/after figures).
 */

export interface ChartProps {
  colors: ColorTokens;
}

/** A row of bars with one visually emphasized (the "so what" value). */
export function BarChart({
  colors,
  values,
  labels,
  highlightIndex,
}: ChartProps & { values: number[]; labels?: string[]; highlightIndex?: number }) {
  const max = Math.max(...values, 1);
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap: 14, height: 140 }}>
      {values.map((v, i) => (
        <div key={i} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
          <div
            style={{
              width: 34,
              height: Math.max(8, (v / max) * 120),
              borderRadius: `${radius.sm}px ${radius.sm}px 4px 4px`,
              background: i === highlightIndex ? colors.accent : colors.surfaceMuted,
              border: `1px solid ${i === highlightIndex ? colors.accent : colors.border}`,
            }}
          />
          {labels?.[i] && (
            <span style={{ fontFamily: fontFamily.sans, fontSize: 13, fontWeight: 600, color: colors.inkFaint }}>
              {labels[i]}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

/** A simple trend line — no axis, no dots, just direction. */
export function Sparkline({ colors, values, width = 220, height = 64 }: ChartProps & { values: number[]; width?: number; height?: number }) {
  const max = Math.max(...values);
  const min = Math.min(...values);
  const range = max - min || 1;
  const points = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * width;
      const y = height - ((v - min) / range) * height;
      return `${x},${y}`;
    })
    .join(" ");

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} fill="none">
      <polyline points={points} stroke={colors.accent} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Two figures side by side — "before vs after" or "A vs B" with real values only. */
export function ComparisonBars({
  colors,
  left,
  right,
}: ChartProps & { left: { label: string; value: string; magnitude: number }; right: { label: string; value: string; magnitude: number } }) {
  const max = Math.max(left.magnitude, right.magnitude, 1);
  const pair = [left, right];
  return (
    <div style={{ display: "flex", gap: 32 }}>
      {pair.map((item, i) => (
        <div key={i} style={{ display: "flex", flexDirection: "column", gap: 10, flex: 1 }}>
          <span style={{ fontFamily: fontFamily.sans, fontSize: 15, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: colors.inkFaint }}>
            {item.label}
          </span>
          <div
            style={{
              height: 10,
              borderRadius: radius.full,
              background: colors.surfaceMuted,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                height: "100%",
                width: `${Math.max(6, (item.magnitude / max) * 100)}%`,
                borderRadius: radius.full,
                background: i === 0 ? colors.inkFaint : colors.accent,
              }}
            />
          </div>
          <span style={{ fontFamily: fontFamily.numeric, fontVariantNumeric: "tabular-nums", fontSize: 30, fontWeight: 750, color: colors.ink }}>
            {item.value}
          </span>
        </div>
      ))}
    </div>
  );
}
