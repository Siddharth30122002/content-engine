import { z } from "zod";
import type { RankedTopic, ResearchItem } from "../types/index.js";
import { extractJsonObject } from "../utils/json.js";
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

export async function rankTopics(items: ResearchItem[]): Promise<RankedTopic[]> {
  // Sort by engagement + India signal, then cap at 55 items to stay within token limits
  const sorted = [...items].sort((a, b) => {
    const aScore = (a.score ?? 0) + (a.comments ?? 0) * 2 + (a.tags.includes("india") ? 500 : 0);
    const bScore = (b.score ?? 0) + (b.comments ?? 0) * 2 + (b.tags.includes("india") ? 500 : 0);
    return bScore - aScore;
  });

  // Keep top items from each source for diversity, then trim to stay well within token limits
  const bySource: Record<string, ResearchItem[]> = {};
  for (const item of sorted) {
    (bySource[item.source] ??= []).push(item);
  }
  const balanced = [
    ...(bySource["news"] ?? []).slice(0, 12),
    ...(bySource["reddit"] ?? []).slice(0, 12),
    ...(bySource["google-trends"] ?? []).slice(0, 8),
  ].slice(0, 30);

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
${hasLiveNews ? "Prefer topics grounded in live news items." : "Use the most specific angles from seed topics."}

Return JSON: { topics: [{ topic, angle, contentType, score, virality, educationalValue, indianRelevance, saveSharePotential, rationale, sourceIds }] }`,
          items: compactItems
        })
      }
    ],
    0.4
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
  return parsed.topics.slice(0, 3) as RankedTopic[];
}
