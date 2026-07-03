import "dotenv/config";
import { z } from "zod";
const envSchema = z.object({
    GROQ_API_KEY: z.string().min(1, "GROQ_API_KEY is required"),
    GROQ_MODEL: z.string().default("llama-3.3-70b-versatile"),
    BRAND_HANDLE: z.string().default("@yourfinancepage"),
    OUTPUT_DIR: z.string().default("output"),
    SCHEDULE_CRON: z.string().default("0 9 * * *"),
    PORT: z.coerce.number().int().positive().default(3000),
    HOST: z.string().default("127.0.0.1"),
    DASHBOARD_PASSWORD: z.string().optional(),
    REDDIT_USER_AGENT: z.string().default("finance-content-engine/1.0"),
    MAX_REDDIT_POSTS_PER_SUB: z.coerce.number().int().positive().default(25),
    MAX_NEWS_ITEMS_PER_FEED: z.coerce.number().int().positive().default(25),
    DRY_RUN: z
        .string()
        .default("false")
        .transform((value) => value.toLowerCase() === "true")
});
export const config = envSchema.parse(process.env);
