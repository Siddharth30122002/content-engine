import path from "node:path";
import { generateContent } from "./ai/generateContent.js";
import { rankTopics } from "./ai/rankTopics.js";
import { upsertGeneratedPost } from "./db/contentPosts.js";
import { fetchTrendingFinanceTopics } from "./research/index.js";
import { generateCarousel } from "./renderer/generateCarousel.js";
import { config } from "./utils/config.js";
import { todayInIndia, writeJson } from "./utils/fs.js";
import { logger } from "./utils/logger.js";
const event = (stage, message, topic) => ({
    time: new Date().toISOString(),
    stage,
    message,
    topic
});
const createRunId = () => `run-${new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
})
    .format(new Date())
    .replaceAll(":", "")}-${String(new Date().getMilliseconds()).padStart(3, "0")}`;
const themeOffsetFromRunId = (runId) => [...runId].reduce((total, character) => total + character.charCodeAt(0), 0);
export async function runEngine(onProgress) {
    const startedAt = new Date().toISOString();
    const runId = createRunId();
    logger.info("Engine run started");
    onProgress?.(event("started", "Engine run started"));
    onProgress?.(event("research", "Fetching Reddit, trends, and finance news"));
    const research = await fetchTrendingFinanceTopics();
    onProgress?.(event("ranking", `Ranking ${research.length} research items with Groq`));
    const rankedTopics = await rankTopics(research);
    logger.info("Topics ranked", { topics: rankedTopics.map((topic) => topic.topic) });
    const generated = [];
    for (const [topicIndex, topic] of rankedTopics.entries()) {
        logger.info("Generating carousel content", { topic: topic.topic });
        onProgress?.(event("content", "Generating carousel content with Groq", topic.topic));
        const content = await generateContent(topic);
        logger.info("Rendering carousel", { topic: topic.topic });
        onProgress?.(event("rendering", "Rendering PNG slides", topic.topic));
        const rendered = await generateCarousel(content, topic.topic, {
            runId,
            themeIndex: themeOffsetFromRunId(runId) + topicIndex
        });
        generated.push({
            topic,
            content,
            outputDir: rendered.outputDir,
            slides: rendered.slidePaths,
            svgs: rendered.svgPaths
        });
        await upsertGeneratedPost({
            outputDir: rendered.outputDir,
            date: todayInIndia(),
            runId,
            folder: path.basename(rendered.outputDir),
            topic,
            caption: `${content.caption}\n\n${content.cta}\n\n${content.hashtags.join(" ")}`
        });
    }
    const finishedAt = new Date().toISOString();
    const outputDate = todayInIndia();
    const result = {
        runId,
        startedAt,
        finishedAt,
        outputDate,
        researchCount: research.length,
        rankedTopics,
        generated
    };
    await writeJson(path.join(config.OUTPUT_DIR, outputDate, runId, "run-summary.json"), result);
    logger.info("Engine run completed", { generated: generated.length });
    onProgress?.(event("completed", `Generated ${generated.length} carousel sets`));
    return result;
}
