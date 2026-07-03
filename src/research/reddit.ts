import crypto from "node:crypto";
import pLimit from "p-limit";
import { config } from "../utils/config.js";
import { fetchWithTimeout } from "../utils/http.js";
import { logger } from "../utils/logger.js";
import type { ResearchItem } from "../types/index.js";

const SUBREDDITS = [
  // India-specific
  "IndiaInvestments",
  "IndiaPersonalFinance",
  "indiainvesting",
  // Global with high Indian participation
  "personalfinance",
  "investing",
  "stocks",
  "financialindependence",
  "mutualfunds",
];

interface RedditListing {
  data?: {
    children?: Array<{
      data?: {
        id: string;
        title: string;
        selftext?: string;
        permalink?: string;
        subreddit?: string;
        score?: number;
        ups?: number;
        num_comments?: number;
        created_utc?: number;
        stickied?: boolean;
        link_flair_text?: string;
      };
    }>;
  };
}

const hash = (value: string) => crypto.createHash("sha1").update(value).digest("hex").slice(0, 12);

async function fetchListing(subreddit: string, sort: "hot" | "top" | "comments"): Promise<ResearchItem[]> {
  const limit = config.MAX_REDDIT_POSTS_PER_SUB;
  const url =
    sort === "comments"
      ? `https://www.reddit.com/r/${subreddit}/search.json?q=*&restrict_sr=1&sort=comments&t=week&limit=${limit}`
      : `https://www.reddit.com/r/${subreddit}/${sort}.json?t=week&limit=${limit}`;

  const response = await fetchWithTimeout(url, {
    headers: { "user-agent": config.REDDIT_USER_AGENT }
  }, 12000);

  if (!response.ok) {
    throw new Error(`Reddit ${subreddit}/${sort} failed with ${response.status}`);
  }

  const listing = (await response.json()) as RedditListing;
  return (listing.data?.children ?? [])
    .map((child): ResearchItem | null => {
      const post = child.data;
      if (!post?.title || post.stickied) return null;

      const postUrl = post.permalink ? `https://www.reddit.com${post.permalink}` : undefined;
      const flair = post.link_flair_text ? `[${post.link_flair_text}] ` : "";
      return {
        id: `reddit-${post.id}-${sort}`,
        source: "reddit",
        title: `${flair}${post.title}`,
        summary: post.selftext?.slice(0, 600),
        url: postUrl,
        subreddit: post.subreddit ?? subreddit,
        publishedAt: post.created_utc ? new Date(post.created_utc * 1000).toISOString() : undefined,
        score: post.score ?? post.ups ?? 0,
        comments: post.num_comments ?? 0,
        tags: [subreddit, sort, ...(isIndiaSubreddit(subreddit) ? ["india"] : [])]
      };
    })
    .filter((item): item is ResearchItem => Boolean(item));
}

function isIndiaSubreddit(sub: string) {
  return ["IndiaInvestments", "IndiaPersonalFinance", "indiainvesting"].includes(sub);
}

export async function fetchRedditTopics(): Promise<ResearchItem[]> {
  const limiter = pLimit(4);
  const jobs = SUBREDDITS.flatMap((subreddit) =>
    (["hot", "top", "comments"] as const).map((sort) =>
      limiter(async () => {
        try {
          return await fetchListing(subreddit, sort);
        } catch (error) {
          logger.warn("Reddit fetch failed", { subreddit, sort, error: String(error) });
          return [];
        }
      })
    )
  );

  const nested = await Promise.all(jobs);
  const byTitle = new Map<string, ResearchItem>();

  for (const item of nested.flat()) {
    const key = hash(`${item.subreddit}:${item.title.toLowerCase()}`);
    const existing = byTitle.get(key);
    if (!existing || (item.score ?? 0) + (item.comments ?? 0) > (existing.score ?? 0) + (existing.comments ?? 0)) {
      byTitle.set(key, item);
    }
  }

  return [...byTitle.values()];
}
