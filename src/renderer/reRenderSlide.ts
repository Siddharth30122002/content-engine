import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { renderSlideDocument } from "../design/renderSlide.js";
import type { Theme } from "../design/theme.js";
import type { CarouselContent } from "../types/index.js";
import { config } from "../utils/config.js";
import { writeJson } from "../utils/fs.js";
import { buildApplyOverridesScript, type ElementBox } from "./editableElements.js";

async function captureSlideSvg(pngPath: string): Promise<string> {
  const pngBuffer = await readFile(pngPath);
  const base64 = pngBuffer.toString("base64");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350">`,
    `  <image href="data:image/png;base64,${base64}" x="0" y="0" width="1080" height="1350"/>`,
    `</svg>`,
  ].join("\n");
}

/** The theme is persisted on generation (content.visual.theme) so re-rendering one slide later reproduces identical colors — never recomputed from the topic name at edit time. */
function requireTheme(content: CarouselContent): Theme {
  const theme = content.visual?.theme;
  if (!theme) throw new Error("This topic has no saved design — regenerate it before editing.");
  return theme;
}

interface RerenderResult {
  elements: ElementBox[];
}

/**
 * Re-renders one slide's full HTML document via the design system, applies
 * saved element overrides from the freeform dashboard editor, and
 * overwrites that slide's PNG/SVG in place. Also re-captures the resulting
 * geometry (post reparent, coordinates are stable) so the editor stays in sync.
 */
export async function rerenderSlide(
  outputDir: string,
  content: CarouselContent,
  slideIndex: number,
  elements: ElementBox[]
): Promise<RerenderResult> {
  const theme = requireTheme(content);
  const html = renderSlideDocument({ content, slideIndex, theme, brand: config.BRAND_HANDLE });

  const browser = await chromium.launch({ headless: true });
  try {
    // Match generateCarousel.ts's resolution so re-rendered slides stay as sharp as freshly generated ones.
    const page = await browser.newPage({ viewport: { width: 1080, height: 1350 }, deviceScaleFactor: 3 });
    await page.setContent(html, { waitUntil: "domcontentloaded" });
    await page.evaluate("document.fonts.ready");
    await page.evaluate(buildApplyOverridesScript(elements));

    const pngPath = path.join(outputDir, `slide-${slideIndex + 1}.png`);
    await page.locator("#slide").screenshot({ path: pngPath });

    const svgContent = await captureSlideSvg(pngPath);
    await writeFile(path.join(outputDir, `slide-${slideIndex + 1}.svg`), svgContent, "utf8");

    // The saved `elements` already fully describe the desired state (including
    // deleted flags) — that's what applyOverridesScript rendered from, so it's
    // also the authoritative state to persist. Re-capturing from the DOM would
    // drop deleted elements (display:none => zero-size => filtered out),
    // causing them to reappear on the next re-render.
    return { elements };
  } finally {
    await browser.close();
  }
}

/**
 * Re-renders every slide of a carousel from content.json + editor-state
 * overrides. Used after structural edits (reorder / duplicate / delete slide)
 * where page counters and file names shift. Prunes stale slide files when the
 * carousel shrinks.
 */
export async function rerenderCarousel(
  outputDir: string,
  content: CarouselContent,
  editorState: { slides: { index: number; elements: ElementBox[] }[] },
  previousCount: number
): Promise<void> {
  const theme = requireTheme(content);

  const browser = await chromium.launch({ headless: true });
  try {
    // Match generateCarousel.ts's resolution so re-rendered slides stay as sharp as freshly generated ones.
    const page = await browser.newPage({ viewport: { width: 1080, height: 1350 }, deviceScaleFactor: 3 });

    for (let index = 0; index < content.slides.length; index++) {
      const html = renderSlideDocument({ content, slideIndex: index, theme, brand: config.BRAND_HANDLE });
      await page.setContent(html, { waitUntil: "domcontentloaded" });
      await page.evaluate("document.fonts.ready");

      const overrides = editorState.slides.find((s) => s.index === index)?.elements;
      if (overrides?.length) await page.evaluate(buildApplyOverridesScript(overrides));

      const pngPath = path.join(outputDir, `slide-${index + 1}.png`);
      await page.locator("#slide").screenshot({ path: pngPath });
      const svgContent = await captureSlideSvg(pngPath);
      await writeFile(path.join(outputDir, `slide-${index + 1}.svg`), svgContent, "utf8");
    }
  } finally {
    await browser.close();
  }

  for (let index = content.slides.length; index < previousCount; index++) {
    await rm(path.join(outputDir, `slide-${index + 1}.png`), { force: true });
    await rm(path.join(outputDir, `slide-${index + 1}.svg`), { force: true });
  }
}

export async function updateEditorStateSlide(
  outputDir: string,
  slideIndex: number,
  elements: ElementBox[]
): Promise<void> {
  const statePath = path.join(outputDir, "editor-state.json");
  let state: { slides: { index: number; elements: ElementBox[] }[] };
  try {
    state = JSON.parse(await readFile(statePath, "utf8"));
  } catch {
    state = { slides: [] };
  }
  const existing = state.slides.find((s) => s.index === slideIndex);
  if (existing) existing.elements = elements;
  else state.slides.push({ index: slideIndex, elements });
  await writeJson(statePath, state);
}
