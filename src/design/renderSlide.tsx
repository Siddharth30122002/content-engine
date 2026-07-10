import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CarouselContent, CarouselSlide } from "../types/index.js";
import { CANVAS } from "./tokens.js";
import { resolveTheme, type Theme } from "./theme.js";
import { SLIDE_TEMPLATES, type EnrichedSlide } from "./slides/templates.js";

/**
 * The one entry point that turns AI-generated slide JSON into a finished
 * HTML document. This is the "JSON in, frontend decides how to render"
 * boundary the brief asks for: everything upstream (Groq, the editorial
 * pipeline) only ever produces the CarouselSlide JSON shape — never HTML —
 * and everything downstream of this function is presentation logic with no
 * knowledge of how the content was generated.
 */

const layoutSequence: NonNullable<CarouselSlide["layout"]>[] = [
  "cover", "split", "checklist", "stat", "quote", "steps", "recap",
];

/** Fills in layout/eyebrow/bullets/icon defaults exactly as the pipeline used to, so existing content.json files (any layout value, missing fields) still render correctly. */
export function enrichSlide(content: CarouselContent, index: number): EnrichedSlide {
  const slide = content.slides[index];
  const kicker = index === 0 ? "Finance Basics" : content.title;
  const layout = slide.layout && layoutSequence.includes(slide.layout)
    ? slide.layout
    : layoutSequence[index % layoutSequence.length];

  return {
    ...slide,
    layout,
    eyebrow: slide.eyebrow ?? kicker,
    bullets: slide.bullets ?? [],
    icon: slide.icon ?? "chart",
  };
}

export function resolveSlideTheme(content: CarouselContent, topicName: string): Theme {
  return resolveTheme(content, topicName);
}

/** Global reset + canvas sizing. Everything else is inline styles on the React tree — see design/tokens.ts for why (no external stylesheet dependency for the Playwright screenshot pipeline). */
const GLOBAL_STYLE = `
  *, *::before, *::after { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; }
`;

export interface RenderSlideOptions {
  content: CarouselContent;
  slideIndex: number;
  theme: Theme;
  brand: string;
  footerLeft?: string;
  footerRight?: string;
}

export function renderSlideDocument({
  content,
  slideIndex,
  theme,
  brand,
  footerLeft = "Educational — not financial advice",
  footerRight = "Save & share",
}: RenderSlideOptions): string {
  const slide = enrichSlide(content, slideIndex);
  const Template = SLIDE_TEMPLATES[slide.layout as NonNullable<CarouselSlide["layout"]>] ?? SLIDE_TEMPLATES.split;

  const markup = renderToStaticMarkup(
    React.createElement(Template, {
      colors: theme.colors,
      brand,
      index: slideIndex,
      total: content.slides.length,
      footerLeft,
      footerRight,
      slide,
    })
  );

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>${GLOBAL_STYLE}</style>
</head>
<body style="width:${CANVAS.width}px;height:${CANVAS.height}px;background:${theme.colors.bg};">
${markup}
</body>
</html>`;
}
