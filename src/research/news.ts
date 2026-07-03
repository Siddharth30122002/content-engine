import crypto from "node:crypto";
import { XMLParser } from "fast-xml-parser";
import { config } from "../utils/config.js";
import { fetchWithTimeout } from "../utils/http.js";
import { logger } from "../utils/logger.js";
import type { ResearchItem } from "../types/index.js";

const FEEDS = [
  // Global finance
  { name: "Yahoo Finance", url: "https://finance.yahoo.com/news/rssindex" },
  // India-first sources
  { name: "Moneycontrol Business", url: "https://www.moneycontrol.com/rss/business.xml" },
  { name: "Moneycontrol Markets", url: "https://www.moneycontrol.com/rss/marketreports.xml" },
  { name: "Economic Times Markets", url: "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms" },
  { name: "Economic Times Wealth", url: "https://economictimes.indiatimes.com/wealth/rssfeeds/837555174.cms" },
  { name: "Economic Times MF", url: "https://economictimes.indiatimes.com/mf/rssfeeds/44877228.cms" },
  { name: "Livemint Money", url: "https://www.livemint.com/rss/money" },
  { name: "Livemint Markets", url: "https://www.livemint.com/rss/markets" },
  { name: "Business Standard Finance", url: "https://www.business-standard.com/rss/finance-1.rss" },
  { name: "Business Standard Markets", url: "https://www.business-standard.com/rss/markets-106.rss" },
  { name: "Financial Express Market", url: "https://www.financialexpress.com/market/feed/" },
  { name: "NDTV Profit", url: "https://feeds.feedburner.com/ndtvprofit-latest" },
  // Coverage for IPOs, economy, tax, and startups
  { name: "Moneycontrol IPO", url: "https://www.moneycontrol.com/rss/iponews.xml" },
  { name: "Moneycontrol Economy", url: "https://www.moneycontrol.com/rss/economy.xml" },
  { name: "Economic Times Tax", url: "https://economictimes.indiatimes.com/wealth/tax/rssfeeds/58555061.cms" },
  { name: "Livemint Companies", url: "https://www.livemint.com/rss/companies" },
  { name: "Economic Times Startups", url: "https://economictimes.indiatimes.com/tech/startups/rssfeeds/78570561.cms" },
];

interface RssFeed {
  rss?: {
    channel?: {
      item?: Array<Record<string, unknown>> | Record<string, unknown>;
    };
  };
}

const parser = new XMLParser({ ignoreAttributes: false });
const hash = (value: string) => crypto.createHash("sha1").update(value).digest("hex").slice(0, 12);
const text = (value: unknown) => (typeof value === "string" ? value : undefined);

function stripHtml(value?: string) {
  return value?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function extractSummary(item: Record<string, unknown>): string | undefined {
  const candidates = [
    text(item.description),
    text(item["content:encoded"]),
    text(item.summary),
  ];
  for (const candidate of candidates) {
    const stripped = stripHtml(candidate);
    if (stripped && stripped.length > 30) return stripped.slice(0, 400);
  }
  return undefined;
}

async function fetchFeed(feed: (typeof FEEDS)[number]): Promise<ResearchItem[]> {
  const response = await fetchWithTimeout(feed.url, {}, 12000);
  if (!response.ok) throw new Error(`${feed.name} RSS failed with ${response.status}`);

  const xml = await response.text();
  const parsed = parser.parse(xml) as RssFeed;
  const rawItems = parsed.rss?.channel?.item;
  const items = Array.isArray(rawItems) ? rawItems : rawItems ? [rawItems] : [];

  return items.slice(0, config.MAX_NEWS_ITEMS_PER_FEED).map((item) => {
    const title = text(item.title) ?? "Untitled finance news";
    const pubDate = text(item.pubDate) ?? text(item["dc:date"]);
    const url = text(item.link) ?? text(item.guid);
    const summary = extractSummary(item);

    let publishedAt: string | undefined;
    if (pubDate) {
      try { publishedAt = new Date(pubDate).toISOString(); } catch { /* ignore */ }
    }

    return {
      id: `news-${hash(`${feed.name}:${title}`)}`,
      source: "news" as const,
      title,
      summary,
      url,
      publishedAt,
      tags: [feed.name, "rss", feed.name.toLowerCase().includes("india") || isIndianSource(feed.name) ? "india" : "global"],
    };
  });
}

function isIndianSource(name: string) {
  const indianKeywords = ["moneycontrol", "economic times", "livemint", "business standard", "financial express", "ndtv"];
  return indianKeywords.some((kw) => name.toLowerCase().includes(kw));
}

export async function fetchFinanceNews(): Promise<ResearchItem[]> {
  const results = await Promise.all(
    FEEDS.map(async (feed) => {
      try {
        return await fetchFeed(feed);
      } catch (error) {
        logger.warn("News feed fetch failed", { feed: feed.name, error: String(error) });
        return [];
      }
    })
  );

  const all = results.flat();
  // Deduplicate by title hash to remove near-duplicates across feeds
  const seen = new Set<string>();
  return all.filter((item) => {
    const key = hash(item.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 40));
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
