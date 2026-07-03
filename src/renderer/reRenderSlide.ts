import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import type { CarouselContent } from "../types/index.js";
import { config } from "../utils/config.js";
import { writeJson } from "../utils/fs.js";
import { buildApplyOverridesScript, type ElementBox } from "./editableElements.js";
import { buildEnrichedSlide, type DesignSystem } from "./generateCarousel.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const templatePath = path.join(__dirname, "template.html");

const hydrateSlideScript = (payload: unknown) => `
(() => {
  const payload = ${JSON.stringify(payload)
    .replaceAll("</script", "<\\/script")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029")};
  const { slideData, brand, counter, design, slideIndex } = payload;
  const iconMap = {
    chart: "IDX", rupee: "₹", shield: "SEC", calendar: "CAL",
    check: "✓", alert: "!", bank: "BANK", target: "◎"
  };

  for (const [prop, val] of Object.entries(design.cssVars)) {
    document.documentElement.style.setProperty(prop, val);
  }

  document.body.dataset.design  = design.id;
  document.body.dataset.family  = design.family;
  document.body.dataset.frame   = design.frame;
  document.body.dataset.rhythm  = design.rhythm;
  document.body.dataset.density = design.density;
  document.body.dataset.shape   = design.shape;

  const slide = document.querySelector("#slide");
  slide?.setAttribute("data-layout", slideData.layout);
  slide?.setAttribute("data-slide", String(slideIndex + 1));

  const setText = (sel, val) => {
    for (const el of document.querySelectorAll(sel)) el.textContent = val ?? "";
  };

  setText("[data-brand]",   brand);
  setText("[data-counter]", counter);
  setText("[data-kicker]",  slideData.eyebrow);
  setText("[data-heading]", slideData.heading);
  setText("[data-body]",    slideData.body);
  setText("[data-callout]", slideData.callout);
  setText("[data-stat]",    slideData.stat);
  setText("[data-icon]",    iconMap[slideData.icon ?? "chart"] ?? "◈");
  setText("[data-motif-a]", design.motifLabels[slideIndex % design.motifLabels.length]);
  setText("[data-motif-b]", design.motifLabels[(slideIndex + 2) % design.motifLabels.length]);
  setText("[data-motif-c]", design.motifLabels[(slideIndex + 3) % design.motifLabels.length]);

  const bullets = document.querySelector("[data-bullets]");
  if (bullets) {
    bullets.innerHTML = "";
    for (const bullet of slideData.bullets ?? []) {
      const li = document.createElement("li");
      li.textContent = bullet;
      bullets.appendChild(li);
    }
  }
})()
`;

async function captureSlideSvg(pngPath: string): Promise<string> {
  const pngBuffer = await readFile(pngPath);
  const base64 = pngBuffer.toString("base64");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350">`,
    `  <image href="data:image/png;base64,${base64}" x="0" y="0" width="1080" height="1350"/>`,
    `</svg>`,
  ].join("\n");
}

interface RerenderResult {
  elements: ElementBox[];
}

/**
 * Re-hydrates the curated template for one slide, then reparents/repositions
 * the edited elements onto #slide per the saved geometry, and overwrites the
 * slide's PNG/SVG in place. Also re-captures the resulting geometry (post
 * reparent, coordinates are stable) so the editor stays in sync.
 */
export async function rerenderSlide(
  outputDir: string,
  content: CarouselContent,
  slideIndex: number,
  elements: ElementBox[]
): Promise<RerenderResult> {
  const rendererDesign = content.visual?.rendererDesign;
  if (!rendererDesign) throw new Error("This topic has no saved design — regenerate it before editing.");

  const design: DesignSystem = {
    id: content.visual?.themeId ?? "custom",
    family: rendererDesign.family,
    frame: rendererDesign.frame,
    rhythm: rendererDesign.rhythm,
    density: rendererDesign.density,
    shape: rendererDesign.shape,
    motifLabels: rendererDesign.motifLabels,
    cssVars: rendererDesign.cssVars
  };

  const template = await readFile(templatePath, "utf8");
  const enrichedSlide = buildEnrichedSlide(content, slideIndex);

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1350 }, deviceScaleFactor: 1 });
    await page.setContent(template, { waitUntil: "domcontentloaded" });
    await page.evaluate(
      hydrateSlideScript({
        slideData: enrichedSlide,
        brand: config.BRAND_HANDLE,
        counter: `${slideIndex + 1} / ${content.slides.length}`,
        design,
        slideIndex
      })
    );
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
  const rendererDesign = content.visual?.rendererDesign;
  if (!rendererDesign) throw new Error("This topic has no saved design — regenerate it before editing.");

  const design: DesignSystem = {
    id: content.visual?.themeId ?? "custom",
    family: rendererDesign.family,
    frame: rendererDesign.frame,
    rhythm: rendererDesign.rhythm,
    density: rendererDesign.density,
    shape: rendererDesign.shape,
    motifLabels: rendererDesign.motifLabels,
    cssVars: rendererDesign.cssVars
  };

  const template = await readFile(templatePath, "utf8");
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1350 }, deviceScaleFactor: 1 });

    for (let index = 0; index < content.slides.length; index++) {
      const enrichedSlide = buildEnrichedSlide(content, index);
      await page.setContent(template, { waitUntil: "domcontentloaded" });
      await page.evaluate(
        hydrateSlideScript({
          slideData: enrichedSlide,
          brand: config.BRAND_HANDLE,
          counter: `${index + 1} / ${content.slides.length}`,
          design,
          slideIndex: index
        })
      );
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
