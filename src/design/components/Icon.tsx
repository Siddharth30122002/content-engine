import React from "react";
import { iconStroke } from "../tokens.js";
import type { CarouselSlide } from "../../types/index.js";

/**
 * A single monochrome, outline-only icon set. One stroke weight
 * (`iconStroke`), one viewBox, one visual language across all eight icons —
 * the brief is explicit that mixing icon styles reads as unintentional.
 * These are drawn by hand as plain SVG paths rather than pulled from an
 * icon font/library so the renderer has zero external asset dependency and
 * every icon guaranteed to render identically in headless Chromium.
 *
 * Icons support content (they sit beside an eyebrow or inside a small
 * marker) — they are never the dominant element of a slide.
 */

export type IconName = NonNullable<CarouselSlide["icon"]>;

const PATHS: Record<IconName, React.ReactNode> = {
  rupee: (
    <>
      <path d="M7 6h10" />
      <path d="M7 10h10" />
      <path d="M7 6c5 0 8 1.6 8 4.5S12 15 7 15" />
      <path d="M7 15l7 7" />
    </>
  ),
  chart: (
    <>
      <path d="M5 19V9" />
      <path d="M12 19V5" />
      <path d="M19 19v-6" />
      <path d="M4 19h16" />
    </>
  ),
  shield: <path d="M12 3l7 3v6c0 4.5-3 7.7-7 9-4-1.3-7-4.5-7-9V6l7-3z" />,
  calendar: (
    <>
      <rect x="4" y="5.5" width="16" height="15" rx="2.4" />
      <path d="M4 10h16" />
      <path d="M8 3.5v3.5" />
      <path d="M16 3.5v3.5" />
    </>
  ),
  check: <path d="M5 12.5l4.8 4.8L19 7.4" />,
  alert: (
    <>
      <path d="M12 4l9 16H3l9-16z" />
      <path d="M12 10.5v4" />
      <path d="M12 17.2v.1" />
    </>
  ),
  bank: (
    <>
      <path d="M4 10.5L12 5l8 5.5" />
      <path d="M5.5 10.5v8" />
      <path d="M10.5 10.5v8" />
      <path d="M13.5 10.5v8" />
      <path d="M18.5 10.5v8" />
      <path d="M4 19.5h16" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3.6" />
      <circle cx="12" cy="12" r="0.6" fill="currentColor" stroke="none" />
    </>
  ),
};

export function Icon({ name, size = 24, color }: { name: IconName; size?: number; color: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={iconStroke}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {PATHS[name] ?? PATHS.chart}
    </svg>
  );
}
