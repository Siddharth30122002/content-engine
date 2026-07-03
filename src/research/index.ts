import { fetchFinanceNews } from "./news.js";
import { fetchRedditTopics } from "./reddit.js";
import { fetchGoogleTrendsTopics } from "./trends.js";
import type { ResearchItem } from "../types/index.js";
import { logger } from "../utils/logger.js";

export async function fetchTrendingFinanceTopics(): Promise<ResearchItem[]> {
  logger.info("Fetching research sources");
  const [reddit, trends, news] = await Promise.all([
    fetchRedditTopics(),
    fetchGoogleTrendsTopics(),
    fetchFinanceNews()
  ]);

  const items = [...reddit, ...trends, ...news];
  logger.info("Research fetch completed", {
    reddit: reddit.length,
    trends: trends.length,
    news: news.length,
    total: items.length
  });

  return items;
}
