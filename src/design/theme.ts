import type { CarouselContent } from "../types/index.js";
import { buildColorTokens, DEFAULT_ACCENT_HUE, type ColorTokens } from "./tokens.js";

/**
 * Resolves one theme (color mode + accent hue) per carousel — not per
 * slide, and not per run. Every slide in a carousel shares the same theme
 * so the set reads as one coherent piece, and the theme is a pure function
 * of the topic (not a random run seed) so re-rendering a single slide in
 * the dashboard editor always reproduces the same colors.
 */
export interface Theme {
  mode: "light" | "dark";
  colors: ColorTokens;
}

const hashString = (value: string) => [...value].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 2166136261);

const isHex = (value: string) => /^#[0-9a-f]{6}$/i.test(value);

function hexHue(hex: string): number | undefined {
  if (!isHex(hex)) return undefined;
  const r = Number.parseInt(hex.slice(1, 3), 16) / 255;
  const g = Number.parseInt(hex.slice(3, 5), 16) / 255;
  const b = Number.parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta === 0) return undefined; // greyscale — not a usable accent signal

  let h: number;
  if (max === r) h = ((g - b) / delta) % 6;
  else if (max === g) h = (b - r) / delta + 2;
  else h = (r - g) / delta + 4;

  h *= 60;
  return h < 0 ? h + 360 : h;
}

/**
 * Pulls an accent hue from the AI's suggested art-direction palette, if it
 * offers a usable (non-greyscale) color — this is the ONLY influence topic
 * content has on the visual system. Falls back to a deterministic
 * topic-name hash so re-renders stay stable, then to the brand default.
 */
function resolveAccentHue(content: CarouselContent, topicName: string): number {
  const palette = content.visual?.artDirection?.palette ?? [];
  for (const color of palette) {
    const hue = hexHue(color);
    if (hue !== undefined) return hue;
  }
  if (topicName) return hashString(topicName) % 360;
  return DEFAULT_ACCENT_HUE;
}

/**
 * Light vs dark is chosen once per carousel, deterministically, from the
 * topic name — not randomly per run. "Breaking news / alert" style content
 * (negative framing) reads well in dark; steady educational content reads
 * well in light. Absent a strong signal either way, alternate deterministically
 * so a run of several carousels doesn't produce five dark decks in a row.
 */
function resolveMode(topicName: string): "light" | "dark" {
  const lower = topicName.toLowerCase();
  if (/(crash|fall|drop|loss|scam|penalty|warning|deadline)/.test(lower)) return "dark";
  if (/(guide|checklist|how to|explained|basics)/.test(lower)) return "light";
  return hashString(topicName) % 2 === 0 ? "light" : "dark";
}

export function resolveTheme(content: CarouselContent, topicName: string): Theme {
  const mode = resolveMode(topicName);
  const hue = resolveAccentHue(content, topicName);
  return { mode, colors: buildColorTokens(mode, hue) };
}
