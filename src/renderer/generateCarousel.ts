import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import type { CarouselContent, CarouselSlide } from "../types/index.js";
import { config } from "../utils/config.js";
import { ensureDir, safeSlug, todayInIndia, writeJson } from "../utils/fs.js";
import { captureElementsScript, type EditorState, type ElementBox } from "./editableElements.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const templatePath = path.join(__dirname, "template.html");

export interface GenerateCarouselOptions {
  runId: string;
  themeIndex: number;
}

export const layoutSequence = ["cover", "split", "checklist", "stat", "quote", "steps", "recap"] as const;

export interface DesignSystem {
  id: string;
  cssVars: Record<string, string>;
  family: string;
  frame: string;
  shape: string;
  rhythm: string;
  density: string;
  motifLabels: string[];
}

/** Same enrichment applied at generation time; re-derived at re-render time so slide markup matches. */
export function buildEnrichedSlide(content: CarouselContent, index: number): CarouselSlide & {
  layout: (typeof layoutSequence)[number];
  eyebrow: string;
  bullets: string[];
  icon: NonNullable<CarouselSlide["icon"]>;
} {
  const slide = content.slides[index];
  const kicker = index === 0 ? "Finance basics" : content.title;
  return {
    ...slide,
    // Prefer the slide's stored layout so slides keep their design when
    // reordered/duplicated in the editor; fall back to the fixed sequence.
    layout:  slide.layout && layoutSequence.includes(slide.layout as (typeof layoutSequence)[number])
      ? (slide.layout as (typeof layoutSequence)[number])
      : layoutSequence[index % layoutSequence.length],
    eyebrow: slide.eyebrow ?? kicker,
    bullets: slide.bullets ?? [],
    icon:    slide.icon ?? "chart"
  };
}

// ── Color helpers ────────────────────────────────────────────────────────────

const hslToHex = (h: number, s: number, l: number): string => {
  const sn = s / 100;
  const ln = l / 100;
  const a = sn * Math.min(ln, 1 - ln);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const color = ln - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * Math.max(0, Math.min(1, color)))
      .toString(16)
      .padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
};

const hexToRgb = (hex: string) => {
  const v = hex.replace("#", "");
  return {
    r: Number.parseInt(v.slice(0, 2), 16),
    g: Number.parseInt(v.slice(2, 4), 16),
    b: Number.parseInt(v.slice(4, 6), 16)
  };
};

const luminance = (hex: string) => {
  const { r, g, b } = hexToRgb(hex);
  return [r, g, b]
    .map((v) => {
      const n = v / 255;
      return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
    })
    .reduce((acc, v, i) => acc + v * [0.2126, 0.7152, 0.0722][i], 0);
};

const contrast = (a: string, b: string) => {
  const li = Math.max(luminance(a), luminance(b));
  const da = Math.min(luminance(a), luminance(b));
  return (li + 0.05) / (da + 0.05);
};

const isHex = (v: string) => /^#[0-9a-f]{6}$/i.test(v);

const alpha = (hex: string, a: number) => {
  if (!isHex(hex)) return `rgba(255,255,255,${a})`;
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
};

const readableTextFor = (bg: string, palette: string[]) => {
  if (!isHex(bg)) return "#101418";
  const candidates = [...palette.filter(isHex), "#0B0F14", "#F8F6ED", "#FFFFFF"];
  return candidates.sort((a, b) => contrast(b, bg) - contrast(a, bg))[0];
};

// ── Hash helpers ─────────────────────────────────────────────────────────────

const hashString = (v: string) =>
  [...v].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 2166136261);

/** Stable per-topic hue derived from topic name (golden-angle distribution). */
const topicHue = (topicName: string) => Math.round((hashString(topicName) * 137.508) % 360);

/**
 * Generate a harmonious 5-color palette from the topic name + run seed.
 * Used when the AI palette is absent or has too few valid hex colors.
 */
const generateTopicPalette = (topicName: string, runSeed: number): string[] => {
  const h1 = topicHue(topicName);
  const h2 = (h1 + 148 + (runSeed % 62)) % 360;
  const h3 = (h1 + 238 + (runSeed % 44)) % 360;
  // Alternate between dark (3/4) and light (1/4) backgrounds for variety
  const useDark = runSeed % 4 !== 0;

  if (useDark) {
    return [
      hslToHex(h1, 20, 9),               // deep bg
      hslToHex(h1, 10, 94),              // light surface
      hslToHex(h2, 76, 52),              // primary accent
      hslToHex(h3, 84, 60),              // secondary accent
      hslToHex((h2 + 42) % 360, 70, 64) // tertiary accent
    ];
  }
  return [
    hslToHex(h1, 10, 96),               // light bg
    hslToHex(h1, 20, 10),              // dark surface
    hslToHex(h2, 72, 44),              // primary accent
    hslToHex(h3, 78, 38),              // secondary accent
    hslToHex((h2 + 42) % 360, 66, 52) // tertiary accent
  ];
};

// ── Design system ─────────────────────────────────────────────────────────────

const pick = (values: string[], index: number) => values[index % values.length];

const pickFontMode = (typography: string) => {
  const v = typography.toLowerCase();
  if (v.includes("mono") || v.includes("terminal") || v.includes("dashboard") || v.includes("code")) return "mono";
  if (v.includes("newspaper") || v.includes("editorial") || v.includes("magazine") || v.includes("broadsheet")) return "editorial";
  if (v.includes("luxury") || v.includes("premium") || v.includes("elegant") || v.includes("serif")) return "premium";
  if (v.includes("bold") || v.includes("heavy") || v.includes("condensed") || v.includes("poster")) return "display";
  return "modern";
};

const fontStacks = {
  editorial: {
    heading: 'Georgia, "Times New Roman", serif',
    body: 'Inter, ui-sans-serif, system-ui, sans-serif'
  },
  mono: {
    heading: '"SF Mono", "Roboto Mono", ui-monospace, Menlo, monospace',
    body: 'Inter, ui-sans-serif, system-ui, sans-serif'
  },
  premium: {
    heading: '"Avenir Next", "Helvetica Neue", Arial, sans-serif',
    body: 'Inter, ui-sans-serif, system-ui, sans-serif'
  },
  display: {
    heading: 'Impact, "Arial Black", ui-sans-serif, sans-serif',
    body: 'Inter, ui-sans-serif, system-ui, sans-serif'
  },
  modern: {
    heading: 'Inter, ui-sans-serif, system-ui, sans-serif',
    body: 'Inter, ui-sans-serif, system-ui, sans-serif'
  }
};

const families = ["atlas", "poster", "ledger", "terminal", "editorial", "studio", "neon", "blueprint", "paper"];
const frames   = ["edge-index", "folio", "instrument", "gallery", "terminal", "tear-sheet", "grid", "ruled"];
const rhythms  = ["asymmetric", "stacked", "modular", "compressed", "wide", "centered"];
const densities = ["airy", "balanced", "dense"];
const shapes   = ["slab", "pill", "notch", "ticket", "plate", "sharp"];

const createDesignSystem = (
  content: CarouselContent,
  topicName: string,
  options: GenerateCarouselOptions
): DesignSystem => {
  const artDirection = content.visual?.artDirection;
  const runSeed = hashString(`${options.runId}:${options.themeIndex}`);
  const combined = hashString(`${options.runId}:${options.themeIndex}:${topicName}:${artDirection?.concept ?? ""}`);

  // Use AI palette if it has 4+ valid hex colors; otherwise generate a topic-specific one
  const aiPalette = (artDirection?.palette ?? []).filter((c) => isHex(c));
  const colors = aiPalette.length >= 4 ? aiPalette : generateTopicPalette(topicName, runSeed);

  // Guarantee visual variety within a single run: each topic (themeIndex offset 0,1,2) gets a different family
  const familyBaseIndex = runSeed % families.length;
  const family = families[(familyBaseIndex + (options.themeIndex % families.length)) % families.length];

  const useLightSurface = family === "ledger" || family === "editorial" || family === "paper";
  const bg = useLightSurface ? (colors[1] ?? colors[0]) : colors[0];
  const surface = useLightSurface ? colors[0] : (colors[1] ?? colors[0]);
  const accent  = colors[2] ?? colors[0];
  const accent2 = colors[3] ?? colors[2] ?? colors[0];
  const accent3 = colors[4] ?? colors[3] ?? colors[2] ?? colors[0];
  const ink = readableTextFor(bg, colors);
  const isDark = isHex(bg) ? luminance(bg) < 0.42 : combined % 2 === 0;

  const typeMode = pickFontMode(`${artDirection?.typography ?? ""} ${artDirection?.composition ?? ""}`);
  const fonts = fontStacks[typeMode];

  const motifs = artDirection?.motifs?.length
    ? artDirection.motifs
    : ["ticker tape", "₹ mark", "market arc", "data receipt", "annotation tag"];

  return {
    id: `ds-${combined.toString(36)}`,
    family,
    frame:   frames[combined % frames.length],
    rhythm:  rhythms[Math.floor(combined / 7) % rhythms.length],
    density: densities[Math.floor(combined / 13) % densities.length],
    shape:   shapes[Math.floor(combined / 17) % shapes.length],
    motifLabels: motifs.slice(0, 5),
    cssVars: {
      "--bg":            bg,
      "--bg2":           surface,
      "--ink":           ink,
      "--muted":         isDark ? "rgba(248,246,237,0.72)" : "rgba(16,20,24,0.66)",
      "--accent":        accent,
      "--accent2":       accent2,
      "--accent3":       accent3,
      "--panel":         isDark ? "rgba(255,255,255,0.10)" : "rgba(255,255,255,0.68)",
      "--panel-strong":  isDark ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.86)",
      "--line":          isDark ? "rgba(248,246,237,0.18)" : "rgba(16,20,24,0.16)",
      "--shadow-color":  alpha(accent, isDark ? 0.26 : 0.18),
      "--heading-font":  fonts.heading,
      "--body-font":     fonts.body,
      "--headline-scale": String(1 + ((combined % 11) - 5) / 100),
      "--texture-opacity": String(0.08 + (combined % 9) / 100),
      "--angle":         `${-18 + (combined % 37)}deg`,
      "--corner":        `${6 + (combined % 14)}px`,
      "--mesh-x":        `${8 + (combined % 82)}%`,
      "--mesh-y":        `${10 + (Math.floor(combined / 3) % 74)}%`,
      "--stripe":        `${42 + (combined % 54)}px`,
      "--glow":          alpha(accent, 0.45),
      "--glow2":         alpha(accent2, 0.35),
    }
  };
};

// ── Browser-side hydration script ────────────────────────────────────────────

const browserLiteral = (v: unknown) =>
  JSON.stringify(v)
    .replaceAll("</script", "<\\/script")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");

const hydrateSlideScript = (payload: unknown) => `
(() => {
  const payload = ${browserLiteral(payload)};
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

  const template  = await readFile(templatePath, "utf8");
  const browser   = await chromium.launch({ headless: true });
  const slidePaths: string[] = [];
  const svgPaths:   string[] = [];
  const designSystem = createDesignSystem(content, topicName, options);
  const editorState: EditorState = { slides: [] };

  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1350 }, deviceScaleFactor: 1 });

    for (const [index] of content.slides.entries()) {
      const enrichedSlide = buildEnrichedSlide(content, index);

      await page.setContent(template, { waitUntil: "domcontentloaded" });
      await page.evaluate(
        hydrateSlideScript({
          slideData:  enrichedSlide,
          brand:      config.BRAND_HANDLE,
          counter:    `${index + 1} / ${content.slides.length}`,
          design:     designSystem,
          slideIndex: index
        })
      );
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
      themeId: designSystem.id,
      rendererDesign: {
        family:      designSystem.family,
        frame:       designSystem.frame,
        rhythm:      designSystem.rhythm,
        density:     designSystem.density,
        shape:       designSystem.shape,
        motifLabels: designSystem.motifLabels,
        cssVars:     designSystem.cssVars
      }
    }
  });

  await writeFile(
    path.join(outputDir, "caption.txt"),
    `${content.caption}\n\n${content.cta}\n\n${content.hashtags.join(" ")}\n`,
    "utf8"
  );

  return { outputDir, slidePaths, svgPaths };
}
