import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { renderSlideDocument, resolveSlideTheme } from "../design/renderSlide.js";
import type { CarouselContent } from "../types/index.js";
import { config } from "../utils/config.js";
import { ensureDir, safeSlug, todayInIndia, writeJson } from "../utils/fs.js";
import { captureElementsScript, type EditorState, type ElementBox } from "./editableElements.js";

export interface GenerateCarouselOptions {
  runId: string;
  /** Retained for API compatibility with callers; the design system no longer
   * uses this to pick a random visual family — theme is now a deterministic
   * function of the topic (see src/design/theme.ts) so every render of the
   * same topic looks the same. */
  themeIndex: number;
}

// ── SVG export ────────────────────────────────────────────────────────────────

/**
 * Build a self-contained SVG that embeds the slide PNG as a base64 image.
 * This renders correctly in all viewers (Finder, Preview, Figma, Inkscape,
 * browsers) unlike a foreignObject approach which only works in browsers.
 */
async function captureSlideSvg(pngPath: string): Promise<string> {
  const pngBuffer = await readFile(pngPath);
  const base64 = pngBuffer.toString("base64");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350">`,
    `  <image href="data:image/png;base64,${base64}" x="0" y="0" width="1080" height="1350"/>`,
    `</svg>`,
  ].join("\n");
}

// ── Public API ────────────────────────────────────────────────────────────────

export async function generateCarousel(content: CarouselContent, topicName: string, options: GenerateCarouselOptions) {
  const date = todayInIndia();
  const outputDir = path.join(config.OUTPUT_DIR, date, options.runId, safeSlug(topicName));
  await ensureDir(outputDir);

  const browser = await chromium.launch({ headless: true });
  const slidePaths: string[] = [];
  const svgPaths: string[] = [];
  const theme = resolveSlideTheme(content, topicName);
  const editorState: EditorState = { slides: [] };

  try {
    // deviceScaleFactor renders at higher pixel density (same 1080x1350 CSS layout,
    // more physical pixels captured) — this is purely a resolution/sharpness setting,
    // it does not change any sizing, spacing, or design.
    const page = await browser.newPage({ viewport: { width: 1080, height: 1350 }, deviceScaleFactor: 3 });

    for (const [index] of content.slides.entries()) {
      const html = renderSlideDocument({ content, slideIndex: index, theme, brand: config.BRAND_HANDLE });

      await page.setContent(html, { waitUntil: "domcontentloaded" });
      await page.evaluate("document.fonts.ready");

      // PNG — used for dashboard thumbnails
      const pngPath = path.join(outputDir, `slide-${index + 1}.png`);
      await page.locator("#slide").screenshot({ path: pngPath });
      slidePaths.push(pngPath);

      // SVG — self-contained export with embedded PNG (renders in all viewers)
      const svgContent = await captureSlideSvg(pngPath);
      const svgPath = path.join(outputDir, `slide-${index + 1}.svg`);
      await writeFile(svgPath, svgContent, "utf8");
      svgPaths.push(svgPath);

      // Element geometry snapshot — powers the freeform dashboard editor
      const elements = (await page.evaluate(captureElementsScript)) as ElementBox[];
      editorState.slides.push({ index, elements });
    }
  } finally {
    await browser.close();
  }

  await writeJson(path.join(outputDir, "editor-state.json"), editorState);

  await writeJson(path.join(outputDir, "content.json"), {
    ...content,
    visual: {
      ...content.visual,
      themeId: `${theme.mode}-${theme.colors.accent}`,
      theme,
    },
  });

  await writeFile(
    path.join(outputDir, "caption.txt"),
    `${content.caption}\n\n${content.cta}\n\n${content.hashtags.join(" ")}\n`,
    "utf8"
  );

  return { outputDir, slidePaths, svgPaths };
}
