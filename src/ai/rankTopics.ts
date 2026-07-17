import { z } from "zod";
import type { RankedTopic, ResearchItem } from "../types/index.js";
import { extractJsonObject } from "../utils/json.js";
import { logger } from "../utils/logger.js";
import { callGroq } from "./groq.js";

const rankedTopicSchema = z.object({
  topics: z.array(
    z.object({
      topic: z.string(),
      angle: z.string(),
      score: z.number().min(0).max(100),
      virality: z.number().min(0).max(100),
      educationalValue: z.number().min(0).max(100),
      indianRelevance: z.number().min(0).max(100),
      saveSharePotential: z.number().min(0).max(100),
      rationale: z.string(),
      sourceIds: z.array(z.string()),
      contentType: z.enum(["news-breakdown", "explainer", "checklist", "myth-fact", "comparison", "step-guide"]).optional()
    })
  ).min(1).max(3)
});

// ── Freshness helpers ─────────────────────────────────────────────────────────
//
// Without these, every run re-derives the same shortlist from the same
// research pool and Groq re-picks the same 3 topics. Two mechanisms fix that:
// 1. a deterministic token-overlap filter drops research items that near-match
//    recently generated post titles (the hard backstop), and
// 2. the surviving shortlist is shuffled per run + the recent titles are put
//    in the prompt as an explicit avoid-list (the soft variety nudge).

const STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "of", "in", "on", "to", "for", "with", "vs",
  "is", "are", "how", "why", "what", "your", "you", "india", "indian", "2024", "2025", "2026",
]);

const topicTokens = (text: string): Set<string> =>
  new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9₹%\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOPWORDS.has(w))
  );

const tokenOverlap = (a: Set<string>, b: Set<string>): number => {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared++;
  return shared / Math.min(a.size, b.size);
};

/** True when a candidate title covers essentially the same story as a recent post. */
const resemblesRecentPost = (title: string, recentTokenSets: Set<string>[]): boolean => {
  const tokens = topicTokens(title);
  return recentTokenSets.some((recent) => tokenOverlap(tokens, recent) >= 0.55);
};

const shuffle = <T>(list: T[]): T[] => {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

export interface RecentPost {
  title: string;
  angle: string | null;
}

export async function rankTopics(items: ResearchItem[], recentPosts: RecentPost[] = []): Promise<RankedTopic[]> {
  const recentTokenSets = recentPosts.map((post) => topicTokens(`${post.title} ${post.angle ?? ""}`));

  // Hard freshness filter: drop research items that near-duplicate a recently
  // generated post, so an already-covered story can't even reach the shortlist.
  // Keep the pool usable if history would wipe out (almost) everything.
  const unseen = items.filter((item) => !resemblesRecentPost(`${item.title} ${item.summary ?? ""}`, recentTokenSets));
  const pool = unseen.length >= 10 ? unseen : items;

  // Sort by engagement + India signal, then cap at 55 items to stay within token limits
  const sorted = [...pool].sort((a, b) => {
    const aScore = (a.score ?? 0) + (a.comments ?? 0) * 2 + (a.tags.includes("india") ? 500 : 0);
    const bScore = (b.score ?? 0) + (b.comments ?? 0) * 2 + (b.tags.includes("india") ? 500 : 0);
    return bScore - aScore;
  });

  // Keep top items from each source for diversity, then trim to stay well within token limits.
  // The final shuffle varies the order Groq sees each run — with identical
  // ordering the model anchors on the first strong items and re-picks them.
  const bySource: Record<string, ResearchItem[]> = {};
  for (const item of sorted) {
    (bySource[item.source] ??= []).push(item);
  }
  const balanced = shuffle([
    ...(bySource["news"] ?? []).slice(0, 14),
    ...(bySource["reddit"] ?? []).slice(0, 12),
    ...(bySource["google-trends"] ?? []).slice(0, 10),
  ].slice(0, 32));

  const compactItems = balanced.map((item) => ({
    id: item.id,
    src: item.source,
    title: item.title.slice(0, 70),
    summary: item.summary?.slice(0, 70),
    sub: item.subreddit,
    score: item.score,
    comments: item.comments,
    tags: item.tags.slice(0, 2),
    date: item.publishedAt?.slice(0, 10)
  }));

  const hasLiveNews = balanced.some((i) => i.source === "news" && !i.id.includes("seed"));

  // Recent titles go into the prompt as an explicit avoid-list. Capped at 25 —
  // enough to establish "what's been covered" without bloating the prompt.
  const avoidList = recentPosts.slice(0, 25).map((post) => post.title.slice(0, 80));

  const content = await callGroq(
    [
      {
        role: "system",
        content:
          "You are editorial director of a viral Indian finance Instagram account. Pick 3 carousel topics that maximise saves and shares. Return only valid JSON."
      },
      {
        role: "user",
        content: JSON.stringify({
          task: `Pick exactly 3 DISTINCT topics covering 3 different types:
1. News/trend-based — a specific current Indian finance development.
2. Explainer — a counter-intuitive or surprising angle on a finance concept.
3. Practical guide — a checklist or step-by-step with concrete ₹ numbers.

REJECT any topic that is generic (e.g. "Mutual Funds 101", "Why saving matters", "How to invest"). Each topic must have ≥3 specific facts, product names, or data points.
${avoidList.length > 0 ? `\nFRESHNESS RULE: the account has ALREADY PUBLISHED the topics listed in "recentlyPublished". Do NOT pick anything that repeats or closely resembles them — same story, same concept, or same framing all count as repeats. Pick genuinely different stories, or a sharply different angle on a different underlying subject.\n` : ""}
${hasLiveNews ? "Prefer topics grounded in live news items." : "Use the most specific angles from seed topics."}

Return JSON: { topics: [{ topic, angle, contentType, score, virality, educationalValue, indianRelevance, saveSharePotential, rationale, sourceIds }] }`,
          ...(avoidList.length > 0 ? { recentlyPublished: avoidList } : {}),
          items: compactItems
        })
      }
    ],
    0.7
  );

  const raw = extractJsonObject(content);

  // Normalize contentType: the model sometimes returns human-readable labels
  const CONTENT_TYPE_MAP: Record<string, string> = {
    "news":            "news-breakdown",
    "news-based":      "news-breakdown",
    "news/trend":      "news-breakdown",
    "news/trend-based":"news-breakdown",
    "trending":        "news-breakdown",
    "trend":           "news-breakdown",
    "explainer":       "explainer",
    "educational":     "explainer",
    "myth-fact":       "myth-fact",
    "myth":            "myth-fact",
    "myth/fact":       "myth-fact",
    "checklist":       "checklist",
    "comparison":      "comparison",
    "step-guide":      "step-guide",
    "practical":       "step-guide",
    "practical guide": "step-guide",
    "how-to":          "step-guide",
    "guide":           "step-guide",
  };

  if (raw && typeof raw === "object" && Array.isArray((raw as Record<string,unknown>).topics)) {
    for (const t of (raw as Record<string,unknown[]>).topics) {
      if (t && typeof t === "object") {
        const topic = t as Record<string, unknown>;
        if (typeof topic.contentType === "string") {
          const key = topic.contentType.toLowerCase().trim();
          topic.contentType = CONTENT_TYPE_MAP[key] ?? "explainer";
        }
      }
    }
  }

  const parsed = rankedTopicSchema.parse(raw);
  const picked = parsed.topics.slice(0, 3) as RankedTopic[];

  // Backstop: if the model ignored the avoid-list and re-picked a covered
  // story anyway, drop it. Generating fewer topics beats regenerating a
  // duplicate post. Only if EVERY pick is a repeat do we keep them (an
  // empty run helps nobody) — and log loudly so it's visible.
  const fresh = picked.filter(
    (topic) => !resemblesRecentPost(`${topic.topic} ${topic.angle}`, recentTokenSets)
  );
  if (fresh.length === 0 && picked.length > 0) {
    logger.warn("All ranked topics resemble recently published posts — keeping them anyway", {
      topics: picked.map((t) => t.topic)
    });
    return picked;
  }
  if (fresh.length < picked.length) {
    logger.info("Dropped near-duplicate topics from ranking result", {
      dropped: picked.filter((t) => !fresh.includes(t)).map((t) => t.topic)
    });
  }
  return fresh;
}
