import crypto from "node:crypto";
import { XMLParser } from "fast-xml-parser";
import type { ResearchItem } from "../types/index.js";
import { fetchWithTimeout } from "../utils/http.js";
import { logger } from "../utils/logger.js";

const FINANCE_KEYWORDS = [
  "mutual funds", "sip", "nifty", "sensex", "stock market", "personal finance",
  "tax", "income tax", "gst", "ipo", "gold", "fd", "fixed deposit", "insurance",
  "loan", "home loan", "credit card", "budget", "inflation", "rbi", "repo rate",
  "nps", "ppf", "elss", "ulip", "nifty 50", "smallcap", "midcap", "sectoral fund",
  "sebi", "demat", "upi", "fintech", "startup funding", "unicorn", "rupee",
  "gdp", "bank nifty", "fii", "dii", "dividend", "bonus share", "stock split",
  "sovereign gold bond", "reit", "invit", "etf", "index fund", "epf", "epfo",
  "gratuity", "salary", "ctc", "hra", "capital gains", "ltcg", "stcg", "tds",
  "itr", "health insurance", "term insurance", "emi", "personal loan",
  "education loan", "real estate", "property", "mudra", "msme", "pension",
  "atal pension", "sukanya samriddhi", "kisan vikas", "post office scheme",
  "crypto", "bitcoin", "digital rupee", "cbdc", "neobank", "credit score", "cibil"
];

// Diverse evergreen seed topics — varied enough to avoid generic clustering
const EVERGREEN_SEEDS: Array<{ title: string; summary: string; tags: string[] }> = [
  { title: "How to build a ₹1 crore corpus with SIP", summary: "SIP compounding strategies for Indian investors targeting 1 crore", tags: ["sip", "wealth-building"] },
  { title: "Section 80C investments ranked by returns", summary: "PPF vs ELSS vs NPS tax-saving instruments compared", tags: ["tax", "80c", "india"] },
  { title: "New tax regime vs old tax regime India 2024-25", summary: "Which tax regime saves more money for salaried Indians", tags: ["tax", "india"] },
  { title: "Emergency fund rules for Indian households", summary: "How much to save and where to keep emergency funds in India", tags: ["personal-finance", "india"] },
  { title: "RBI repo rate impact on EMIs and FDs", summary: "How interest rate changes affect loans and fixed deposits", tags: ["rbi", "india", "interest-rates"] },
  { title: "Nifty 50 index fund vs actively managed funds India", summary: "Index vs active fund performance in Indian market over 10 years", tags: ["mutual-funds", "india", "index"] },
  { title: "How UPI changed India's payment ecosystem", summary: "UPI growth statistics and impact on fintech in India", tags: ["fintech", "india", "upi"] },
  { title: "Gold vs equity long-term returns India", summary: "20-year comparison of gold and Nifty returns for Indian investors", tags: ["gold", "equity", "india"] },
  { title: "Credit score improvement tips India CIBIL", summary: "How to improve CIBIL score and get better loan rates", tags: ["credit", "cibil", "india"] },
  { title: "SEBI new mutual fund rules investors must know", summary: "Recent SEBI regulations affecting mutual fund investors in India", tags: ["sebi", "mutual-funds", "india"] },
  { title: "How to read an IPO red herring prospectus in 10 minutes", summary: "GMP, price band, anchor investors, and the 5 numbers that matter before applying", tags: ["ipo", "india", "stocks"] },
  { title: "LTCG vs STCG tax on stocks and mutual funds explained", summary: "Capital gains tax rates, ₹1.25 lakh exemption, and harvesting strategies for Indian investors", tags: ["tax", "capital-gains", "india"] },
  { title: "Term insurance vs ULIP: where Indians lose lakhs", summary: "Why mixing insurance and investment destroys returns, with real premium numbers", tags: ["insurance", "india"] },
  { title: "EPF vs NPS vs PPF for retirement corpus", summary: "Interest rates, lock-ins, tax treatment, and which mix builds the biggest retirement fund", tags: ["retirement", "epf", "nps", "india"] },
  { title: "Sovereign Gold Bonds vs gold ETFs vs physical gold", summary: "2.5% SGB interest, expense ratios, and taxation compared for Indian gold buyers", tags: ["gold", "sgb", "india"] },
  { title: "How FIIs and DIIs move the Nifty", summary: "What foreign and domestic institutional flows mean for retail investors", tags: ["stocks", "fii", "india"] },
  { title: "Home loan prepayment vs SIP: the ₹50 lakh question", summary: "Whether to prepay an 8.5% home loan or invest the surplus in equity", tags: ["home-loan", "sip", "india"] },
  { title: "Salary structure hacks: HRA, LTA and flexi benefits", summary: "How to structure CTC components to legally reduce income tax", tags: ["salary", "tax", "india"] },
  { title: "REITs in India: rent-like income without buying property", summary: "Embassy, Mindspace, Brookfield REIT yields and how they are taxed", tags: ["reit", "real-estate", "india"] },
  { title: "Digital rupee and UPI: what changes for your money", summary: "RBI's CBDC pilot, UPI growth, and what it means for banks and users", tags: ["upi", "cbdc", "fintech", "india"] },
  { title: "Health insurance mistakes that void claims in India", summary: "Room rent caps, waiting periods, disclosure errors, and how to avoid claim rejection", tags: ["insurance", "health", "india"] },
  { title: "Startup ESOPs in India: taxation and when to exercise", summary: "How ESOPs are taxed at exercise and sale, and the 80-IAC startup deferral", tags: ["esop", "startups", "tax", "india"] },
  { title: "Index fund expense ratios: the 1% that costs ₹40 lakh", summary: "How TER differences compound over 25 years on a ₹20,000 monthly SIP", tags: ["index", "mutual-funds", "india"] },
  { title: "Smallcap vs midcap vs largecap: allocation by age", summary: "SEBI category definitions, drawdown history, and sensible allocation bands", tags: ["stocks", "mutual-funds", "india"] },
];

interface TrendsRss {
  rss?: {
    channel?: {
      item?: Array<Record<string, unknown>> | Record<string, unknown>;
    };
  };
}

const parser = new XMLParser({ ignoreAttributes: false });
const hash = (value: string) => crypto.createHash("sha1").update(value).digest("hex").slice(0, 12);
const text = (value: unknown) => (typeof value === "string" ? value : undefined);

function includesFinanceSignal(title: string, newsTitles: string[]) {
  const haystack = `${title} ${newsTitles.join(" ")}`.toLowerCase();
  return FINANCE_KEYWORDS.some((keyword) => haystack.includes(keyword));
}

export async function fetchGoogleTrendsTopics(): Promise<ResearchItem[]> {
  const url = "https://trends.google.com/trends/trendingsearches/daily/rss?geo=IN";

  try {
    const response = await fetchWithTimeout(url, {}, 12000);
    if (!response.ok) throw new Error(`Google Trends RSS failed with ${response.status}`);

    const xml = await response.text();
    const parsed = parser.parse(xml) as TrendsRss;
    const rawItems = parsed.rss?.channel?.item;
    const items = Array.isArray(rawItems) ? rawItems : rawItems ? [rawItems] : [];

    const trends = items
      .map((item): ResearchItem | null => {
        const title = text(item.title);
        if (!title) return null;

        const approximateTraffic = text(item["ht:approx_traffic"]);
        const news = item["ht:news_item"];
        const newsItems = Array.isArray(news) ? news : news ? [news] : [];
        const newsTitles = newsItems
          .map((entry) => text((entry as Record<string, unknown>)["ht:news_item_title"]))
          .filter(Boolean) as string[];

        if (!includesFinanceSignal(title, newsTitles)) return null;

        return {
          id: `trend-${hash(title)}`,
          source: "google-trends",
          title,
          summary: newsTitles.slice(0, 3).join(" | "),
          url: text(item.link),
          publishedAt: text(item.pubDate) ? new Date(text(item.pubDate) as string).toISOString() : undefined,
          trendTraffic: approximateTraffic,
          tags: ["google-trends", "india", "trending"]
        };
      })
      .filter((item): item is ResearchItem => Boolean(item));

    // Mix live trends with evergreen seeds for diversity
    const seeds = buildEvergreensAsItems();
    logger.info("Google Trends fetch succeeded", { liveCount: trends.length, seedCount: seeds.length });
    return [...trends, ...seeds];
  } catch (error) {
    logger.warn("Google Trends fetch failed — using evergreen seeds only", { error: String(error) });
    return buildEvergreensAsItems();
  }
}

function buildEvergreensAsItems(): ResearchItem[] {
  return EVERGREEN_SEEDS.map((seed) => ({
    id: `trend-seed-${hash(seed.title)}`,
    source: "google-trends" as const,
    title: seed.title,
    summary: seed.summary,
    tags: ["seed", "india", ...seed.tags]
  }));
}
