/**
 * Stakeplot Carousel Design System — Design Tokens
 *
 * This is the single source of truth for every visual decision in the
 * renderer. No component or slide template hard-codes a color, size, or
 * spacing value — everything traces back here. That's what makes every
 * carousel "instantly recognizable as Stakeplot content" regardless of
 * topic: the visual system doesn't change, only the accent hue and the
 * data being displayed change.
 *
 * Design philosophy: this replaces the old system's 9 randomized "design
 * families" (atlas/poster/ledger/terminal/neon/...), decorative motifs
 * (slash bars, orbital rings, ticker tape, micro-charts) and per-run random
 * palettes. Randomizing structure made every carousel look like a different
 * Canva template; a fixed structure with disciplined typography is what
 * makes a publication's output recognizable — nobody randomizes the NYT's
 * grid from article to article.
 */

export const CANVAS = { width: 1080, height: 1350 } as const;

// ── Spacing ──────────────────────────────────────────────────────────────
// 8px base unit. A slide only ever uses values from this scale — consistent
// spacing is what makes "generous whitespace" read as intentional rather
// than accidental empty space.
export const space = {
  0: 0,
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 24,
  6: 32,
  7: 48,
  8: 64,
  9: 96,
  10: 128,
} as const;

// Slide margins: generous on all sides so content never touches the edge.
// At 1080x1350 this reserves ~13% of width and ~10% of height as pure
// margin before any internal whitespace is even counted — the brief's
// "40-50% whitespace" target is a floor, not a ceiling.
export const layout = {
  marginX: 76,
  marginTop: 72,
  marginBottom: 64,
  headerHeight: 52,
  footerHeight: 44,
  headerToContentGap: 56,
  contentToFooterGap: 40,
} as const;

// ── Radius ───────────────────────────────────────────────────────────────
// Three sizes only. No pill shapes, no sharp corners, no per-topic random
// shape variants — one consistent rounded-rect language throughout.
export const radius = {
  sm: 10,
  md: 16,
  lg: 22,
  full: 999, // reserved for the progress dots only
} as const;

// ── Shadow ───────────────────────────────────────────────────────────────
// Soft, low-opacity elevation only. The old system used offset "sticker"
// shadows (18px 18px 0 accentColor) borrowed from poster/sticker design —
// that's a decorative flourish, not information. Premium editorial products
// (Stripe, Linear, Apple) use shadow purely to indicate a surface sits above
// the page, never as a graphic element in its own right.
export const shadow = {
  card: "0 1px 2px rgba(15,23,32,0.04), 0 8px 24px -8px rgba(15,23,32,0.12)",
  cardDark: "0 1px 2px rgba(0,0,0,0.24), 0 12px 32px -8px rgba(0,0,0,0.45)",
} as const;

// ── Motion (tokens only — see docs/design-system.md for usage guidance) ──
// The renderer produces static PNG/SVG output today, so these durations and
// easings aren't consumed at runtime yet. They're defined now so that a
// future video/animated-carousel export path (or a web-based live preview)
// reads motion values from the same token source instead of inventing new
// ones — "future-proof" per the brief, without building unused animation
// code today.
export const motion = {
  duration: { fast: 120, base: 220, slow: 360 },
  easing: {
    standard: "cubic-bezier(0.2, 0.8, 0.2, 1)",
    decelerate: "cubic-bezier(0, 0, 0.2, 1)",
  },
} as const;

// ── Typography ───────────────────────────────────────────────────────────
// Font families are system-first, not an exotic display face. This is a
// deliberate premium choice, not a limitation: Playwright/Chromium renders
// in whatever environment runs the build, and a missing custom font fails
// silently into an ugly fallback. Apple, Stripe, and Linear all lean on ONE
// disciplined sans family and express hierarchy through weight, size, and
// spacing rather than mixing display faces — that restraint is exactly
// what "premium" and "timeless" mean typographically.
export const fontFamily = {
  sans: '"Inter", ui-sans-serif, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  // Used ONLY for tabular figures (statistics, footers with numeric data) —
  // never for headlines. Numeric alignment is a legibility feature, not decoration.
  numeric: '"Inter", ui-sans-serif, -apple-system, sans-serif',
} as const;

/**
 * Type scale tuned for a 1080x1350 canvas viewed at thumbnail size in a
 * feed AND at full size on a phone screen. Typography is the primary visual
 * element per the brief — hierarchy is carried entirely by this scale, not
 * by decoration, so every step is deliberately large relative to a typical
 * web scale.
 */
export const type = {
  display: { size: 128, lineHeight: 0.94, tracking: "-0.02em", weight: 800 }, // large statistic slides
  headline: { size: 62, lineHeight: 1.08, tracking: "-0.015em", weight: 800 }, // slide's one big idea
  headlineTight: { size: 52, lineHeight: 1.1, tracking: "-0.01em", weight: 800 }, // longer headlines (checklist/steps)
  subhead: { size: 32, lineHeight: 1.4, tracking: "0em", weight: 500 }, // supporting line under a headline
  body: { size: 27, lineHeight: 1.55, tracking: "0em", weight: 480 }, // paragraph copy
  bodyLarge: { size: 30, lineHeight: 1.45, tracking: "0em", weight: 500 }, // quote slides
  label: { size: 17, lineHeight: 1.3, tracking: "0.09em", weight: 700 }, // eyebrow / kicker (uppercase)
  caption: { size: 16, lineHeight: 1.4, tracking: "0.01em", weight: 500 }, // footer, source line
  numberInline: { size: 88, lineHeight: 0.98, tracking: "-0.02em", weight: 800 }, // stat card figure
  numberSmall: { size: 44, lineHeight: 1.0, tracking: "-0.01em", weight: 750 }, // comparison figures
} as const;

// ── Color ────────────────────────────────────────────────────────────────
// Two fixed neutral palettes (light + dark) plus a small semantic set
// (positive / negative / warning). The AI-suggested art-direction palette
// contributes exactly ONE thing — the accent hue — via `resolveAccent()`
// below. Everything else is fixed, which is what makes the brand
// recognizable: a reader should know it's Stakeplot before reading a word.

export interface ColorTokens {
  bg: string;
  surface: string;
  surfaceMuted: string;
  border: string;
  borderStrong: string;
  ink: string;
  inkMuted: string;
  inkFaint: string;
  accent: string;
  accentInk: string;
  accentMuted: string;
  positive: string;
  negative: string;
  warning: string;
}

const lightBase = {
  bg: "#FAFAF7",
  surface: "#FFFFFF",
  surfaceMuted: "#F2F1EC",
  border: "rgba(15,23,32,0.10)",
  borderStrong: "rgba(15,23,32,0.16)",
  ink: "#12161C",
  inkMuted: "rgba(18,22,28,0.62)",
  inkFaint: "rgba(18,22,28,0.42)",
  positive: "#1E7D4F",
  negative: "#B23B2E",
  warning: "#A5680F",
};

const darkBase = {
  bg: "#0C0E12",
  surface: "#15181E",
  surfaceMuted: "#1B1F26",
  border: "rgba(248,247,242,0.10)",
  borderStrong: "rgba(248,247,242,0.18)",
  ink: "#F7F6F2",
  inkMuted: "rgba(247,246,242,0.66)",
  inkFaint: "rgba(247,246,242,0.44)",
  positive: "#4ADE94",
  negative: "#F0857A",
  warning: "#F0B84B",
};

/** Default Stakeplot accent when the AI supplies no usable palette — a confident, trustworthy deep teal. Never neon, never a gradient. */
export const DEFAULT_ACCENT_HUE = 168; // deep teal/emerald

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

function hslToHex(h: number, s: number, l: number): string {
  const sn = clamp01(s / 100);
  const ln = clamp01(l / 100);
  const a = sn * Math.min(ln, 1 - ln);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = ln - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * clamp01(c)).toString(16).padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/**
 * Builds the full color token set for one slide. `hue` (0-360) is the only
 * degree of freedom — it comes from `resolveAccent` and shifts the accent
 * family (teal for savings, amber-gold for tax/wealth, etc.) while every
 * other token stays fixed. This is "accent colors only emphasize important
 * information" made structural: there is no code path that lets a
 * non-accent token vary by topic.
 */
export function buildColorTokens(mode: "light" | "dark", hue: number): ColorTokens {
  const base = mode === "dark" ? darkBase : lightBase;
  const accent = hslToHex(hue, mode === "dark" ? 62 : 58, mode === "dark" ? 58 : 40);
  const accentInk = mode === "dark" ? "#0C0E12" : "#FFFFFF";
  const accentMuted = mode === "dark" ? hslToHex(hue, 40, 22) : hslToHex(hue, 45, 92);

  return { ...base, accent, accentInk, accentMuted };
}

/** Icon stroke — single weight, used everywhere. Never mixed with a second stroke width. */
export const iconStroke = 1.75;
