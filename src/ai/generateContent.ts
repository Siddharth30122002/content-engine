import { z } from "zod";
import type { CarouselContent, RankedTopic } from "../types/index.js";
import { extractJsonObject } from "../utils/json.js";
import { logger } from "../utils/logger.js";
import { callGroq } from "./groq.js";

const layouts = ["cover", "split", "checklist", "stat", "quote", "steps", "recap"] as const;
const icons   = ["chart", "rupee", "shield", "calendar", "check", "alert", "bank", "target"] as const;

const defaultHashtags = [
  "#PersonalFinance", "#FinanceIndia", "#MoneyTips", "#InvestingBasics", "#FinancialLiteracy",
  "#IndianStockMarket", "#MutualFundsIndia", "#WealthBuilding", "#FinancialFreedomIndia"
];

const artDirectionSchema = z.object({
  concept:      z.string().min(1),
  mood:         z.string().min(1),
  palette:      z.array(z.string().min(4)).min(4).max(8),
  typography:   z.string().min(1),
  composition:  z.string().min(1),
  motifs:       z.array(z.string().min(1)).min(2).max(8),
  texture:      z.string().min(1),
  dataVizStyle: z.string().min(1),
  novelty:      z.string().min(1)
});

const slideSchema = z.object({
  heading: z.string().min(1),
  body:    z.string().min(1),
  layout:  z.enum(layouts),
  eyebrow: z.string().min(1),
  callout: z.string().optional(),
  stat:    z.string().optional(),
  bullets: z.array(z.string().min(1)).max(5).optional(),
  icon:    z.enum(icons)
});

const carouselSchema = z.object({
  title:    z.string().min(1),
  slides:   z.array(slideSchema).length(7),
  caption:  z.string().min(1),
  cta:      z.string().min(1),
  hashtags: z.array(z.string().min(1)).min(5).max(20),
  visual: z.object({
    themeId:        z.string().optional(),
    templateFamily: z.enum(["explainer", "checklist", "myth-fact", "news-breakdown", "comparison", "step-guide"]),
    tone:           z.string().min(1),
    artDirection:   artDirectionSchema
  })
});

const isHexColor = (v: unknown) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v.trim());

const PALETTE_LIBRARY: Record<string, string[]> = {
  dark_teal:   ["#080e12", "#f0f8f6", "#17c9a4", "#f5c842", "#e84a36"],
  dark_indigo: ["#08091a", "#eef0ff", "#5b6ef5", "#f2a93b", "#e94060"],
  dark_amber:  ["#0f0a02", "#fff8e7", "#f5a623", "#4ecdc4", "#e84a60"],
  dark_forest: ["#070f08", "#f2f8f3", "#27ae60", "#f39c12", "#e74c3c"],
  dark_rose:   ["#120608", "#fff0f2", "#e84a70", "#5b6ef5", "#27ae60"],
  dark_navy:   ["#050c1a", "#eef2ff", "#2563eb", "#f59e0b", "#ef4444"],
  light_mint:  ["#f0faf8", "#050e0c", "#0d9488", "#d97706", "#dc2626"],
  light_sand:  ["#fdf8ef", "#1a0f05", "#c07840", "#2d7dd2", "#e84a36"],
  light_slate: ["#f4f6f9", "#0d1117", "#3b82f6", "#10b981", "#f59e0b"],
};

const paletteKeys = Object.keys(PALETTE_LIBRARY);
const pickFallbackPalette = (seed: number) => PALETTE_LIBRARY[paletteKeys[seed % paletteKeys.length]];

function normalizePalette(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isHexColor).map((c) => (c as string).trim());
}

/** Slides are rendered as plain text — strip markdown emphasis the model sometimes emits. */
const stripMarkdown = (v: unknown) =>
  typeof v === "string" ? v.replace(/\*\*(.+?)\*\*/g, "$1").replace(/__(.+?)__/g, "$1").replace(/(^|\s)\*([^*\n]+)\*(?=\s|$|[.,!?])/g, "$1$2").trim() : v;

function normalizeCarouselContent(value: unknown, topicSeed: number) {
  if (!value || typeof value !== "object") return value;
  const content = value as Record<string, unknown>;
  content.title   = stripMarkdown(content.title);
  content.caption = stripMarkdown(content.caption);
  content.cta     = stripMarkdown(content.cta);

  if (Array.isArray(content.slides)) {
    content.slides = content.slides.slice(0, 7).map((slide, index) => {
      if (!slide || typeof slide !== "object") return slide;
      const s = slide as Record<string, unknown>;
      for (const key of ["heading", "body", "eyebrow", "callout", "stat"]) s[key] = stripMarkdown(s[key]);
      s.layout = layouts[index % layouts.length];
      if (!s.eyebrow || typeof s.eyebrow !== "string" || !s.eyebrow.trim()) {
        s.eyebrow = index === 0 ? "Must Know" : `Point ${index + 1}`;
      }
      if (!icons.includes(s.icon as (typeof icons)[number])) {
        const fallbackIcons: (typeof icons)[number][] = ["rupee", "chart", "check", "alert", "shield", "bank", "target", "calendar"];
        s.icon = fallbackIcons[index % fallbackIcons.length];
      }
      if (Array.isArray(s.bullets)) {
        s.bullets = s.bullets.slice(0, 5).filter((b) => typeof b === "string" && b.trim()).map(stripMarkdown);
      }
      return s;
    });
  }

  const rawHashtags = Array.isArray(content.hashtags)
    ? content.hashtags.filter((t) => typeof t === "string" && t.trim())
    : [];
  content.hashtags = [...new Set([...rawHashtags, ...defaultHashtags])].slice(0, 20);

  const visual       = (content.visual && typeof content.visual === "object" ? content.visual : {}) as Record<string, unknown>;
  const artDirection = (visual.artDirection && typeof visual.artDirection === "object" ? visual.artDirection : {}) as Record<string, unknown>;
  const aiPalette    = normalizePalette(artDirection.palette);
  const palette      = aiPalette.length >= 4 ? aiPalette : pickFallbackPalette(topicSeed);
  const motifs       = Array.isArray(artDirection.motifs)
    ? artDirection.motifs.filter((m) => typeof m === "string" && m.trim()).slice(0, 8)
    : [];

  content.visual = {
    ...visual,
    templateFamily: visual.templateFamily ?? "explainer",
    tone: typeof visual.tone === "string" && visual.tone.trim() ? visual.tone : "premium, editorial finance content",
    artDirection: {
      concept:      typeof artDirection.concept === "string" && artDirection.concept.trim() ? artDirection.concept : "Bespoke editorial carousel for this exact topic",
      mood:         typeof artDirection.mood === "string" && artDirection.mood.trim() ? artDirection.mood : "sharp, trustworthy, modern",
      palette,
      typography:   typeof artDirection.typography === "string" && artDirection.typography.trim() ? artDirection.typography : "bold editorial headlines with analytical body text",
      composition:  typeof artDirection.composition === "string" && artDirection.composition.trim() ? artDirection.composition : "asymmetric magazine-style with structured data moments",
      motifs:       motifs.length >= 2 ? motifs : ["ticker tape", "₹ marks", "market chart fragments", "data annotations"],
      texture:      typeof artDirection.texture === "string" && artDirection.texture.trim() ? artDirection.texture : "subtle halftone grain",
      dataVizStyle: typeof artDirection.dataVizStyle === "string" && artDirection.dataVizStyle.trim() ? artDirection.dataVizStyle : "minimal fintech dashboard annotations",
      novelty:      typeof artDirection.novelty === "string" && artDirection.novelty.trim() ? artDirection.novelty : "Purpose-built for this topic, not a generic template"
    }
  };

  return content;
}

export async function generateContent(topic: RankedTopic): Promise<CarouselContent> {
  const contentType = (topic as RankedTopic & { contentType?: string }).contentType ?? "explainer";
  const isNews      = contentType === "news-breakdown";
  const topicSeed   = [...topic.topic].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0);

  const maxAttempts = 3;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const content = await requestCarouselJson(topic, isNews);
      const normalized = normalizeCarouselContent(extractJsonObject(content), topicSeed);
      return carouselSchema.parse(normalized);
    } catch (error) {
      lastError = error;
      logger.warn("Carousel content generation attempt failed — retrying", {
        topic: topic.topic,
        attempt,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Failed to generate carousel content for "${topic.topic}" after ${maxAttempts} attempts.`);
}

async function requestCarouselJson(topic: RankedTopic, isNews: boolean): Promise<string> {
  return callGroq(
    [
      {
        role: "system",
        content: "You create viral Indian finance Instagram carousels. Be specific: use real ₹ numbers, real products (ELSS/NPS/PPF/SEBI/NSE), real regulations. Never write generic disclaimers as slide content. All text values must be PLAIN TEXT — no markdown, no ** or _ emphasis markers. Return only valid JSON."
      },
      {
        role: "user",
        content: JSON.stringify({
          task: "Generate a 7-slide Instagram carousel (1080×1350px). All 7 slides required. Every field listed below is REQUIRED for each slide.",

          slidePlan: [
            { slide: 1, layout: "cover",     icon: "rupee|chart",   eyebrow: "2-4 UPPERCASE urgency words", heading: "Bold hook, 6-10 words, use a number/claim", body: "1 sentence", callout: "Surprising specific fact/number" },
            { slide: 2, layout: "split",     icon: "alert|bank",    eyebrow: "Why This Matters | The Problem", heading: "Core issue, 5-8 words", body: "2-3 sentences with specific ₹/%/year/product", callout: "Key data point" },
            { slide: 3, layout: "checklist", icon: "check|shield",  eyebrow: "The Facts | Key Rules", heading: "Checklist title, 5-8 words", body: "1-2 line intro", bullets: "4-5 SPECIFIC facts/numbers/products, no platitudes" },
            { slide: 4, layout: "stat",      icon: "chart|rupee",   eyebrow: "By The Numbers", heading: "What the stat means, 5-8 words", body: "1-2 sentences", stat: "Powerful realistic number (₹X Cr | X% | X in Y)", callout: "The 'so what'" },
            { slide: 5, layout: "quote",     icon: "alert|target",  eyebrow: isNews ? "Breaking Down" : "Common Mistake", heading: isNews ? "Most misunderstood part" : "Myth Indians believe", body: "2-3 sentences correcting it with specifics", callout: "Shareable corrected insight" },
            { slide: 6, layout: "steps",     icon: "target|calendar", eyebrow: "Your Action Plan", heading: "Actionable title, 5-8 words", body: "1 line", bullets: "4-5 concrete steps naming the actual app/portal/form" },
            { slide: 7, layout: "recap",     icon: "check",         eyebrow: "Key Takeaways", heading: "Swipe back if you missed anything", body: "1 line", bullets: "3 tweetable must-remember points", callout: "Save/share CTA" }
          ],

          artDirection: `Unique palette matching topic mood (tax→navy+gold, news→charcoal+red, savings→green+amber, fintech→indigo+cyan, gold→brown+gold, insurance→slate+blue). 5-6 valid 6-digit hex values: bg, surface, 3-4 accents.`,

          outputShape: {
            title: "5-10 word carousel title",
            visual: { templateFamily: "explainer|checklist|myth-fact|news-breakdown|comparison|step-guide", tone: "3-8 words", artDirection: { concept: "", mood: "", palette: ["#hex"], typography: "", composition: "", motifs: [""], texture: "", dataVizStyle: "", novelty: "" } },
            slides: "array of 7 slide objects with all fields from slidePlan",
            caption: "2-3 sentence Instagram caption. End: 'Not financial advice — do your own research.'",
            cta: "Share/save/comment CTA",
            hashtags: "5-15 hashtags including topic-specific and Indian finance tags"
          },

          topic
        })
      }
    ],
    0.72
  );
}
