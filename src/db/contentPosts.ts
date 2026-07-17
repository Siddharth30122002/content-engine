import path from "node:path";
import type { ContentScheduleStatus } from "@prisma/client";
import type { ScheduleStatus } from "../publishing/scheduler.js";
import type { RankedTopic } from "../types/index.js";
import { config } from "../utils/config.js";
import { logger } from "../utils/logger.js";
import { prisma } from "./prisma.js";

/** Stable DB key for an on-disk topic folder: the path relative to OUTPUT_DIR. */
export function relativeOutputDir(outputDir: string): string {
  return path.relative(config.OUTPUT_DIR, outputDir).split(path.sep).join("/");
}

export interface UpsertContentPostInput {
  outputDir: string;
  date: string;
  runId: string;
  folder: string;
  topic: RankedTopic;
  caption: string;
}

/**
 * Called right after a carousel is rendered to disk. Failures here must never
 * abort a generation run — the filesystem output (images, content.json) is
 * still the durable artifact even if the DB index write fails, so we log and
 * swallow the error instead of throwing.
 */
export async function upsertGeneratedPost(input: UpsertContentPostInput): Promise<void> {
  const key = relativeOutputDir(input.outputDir);
  try {
    await prisma.contentPost.upsert({
      where: { outputDir: key },
      update: {
        title: input.topic.topic,
        angle: input.topic.angle,
        score: input.topic.score,
        virality: input.topic.virality,
        educationalValue: input.topic.educationalValue,
        indianRelevance: input.topic.indianRelevance,
        saveSharePotential: input.topic.saveSharePotential,
        rationale: input.topic.rationale,
        caption: input.caption
      },
      create: {
        outputDir: key,
        date: input.date,
        runId: input.runId,
        folder: input.folder,
        title: input.topic.topic,
        angle: input.topic.angle,
        score: input.topic.score,
        virality: input.topic.virality,
        educationalValue: input.topic.educationalValue,
        indianRelevance: input.topic.indianRelevance,
        saveSharePotential: input.topic.saveSharePotential,
        rationale: input.topic.rationale,
        caption: input.caption
      }
    });
  } catch (error) {
    logger.error("Failed to index generated post in Postgres", {
      outputDir: key,
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

const scheduleStatusOf = (status: ScheduleStatus["status"]): ContentScheduleStatus =>
  status === "scheduled" ? "SCHEDULED" : "ERROR";

/** Mirrors a schedule/reschedule result (success or failure) into the DB row. Never throws. */
export async function applyScheduleStatus(outputDir: string, status: ScheduleStatus): Promise<void> {
  const key = relativeOutputDir(outputDir);
  try {
    await prisma.contentPost.update({
      where: { outputDir: key },
      data: {
        scheduleStatus: scheduleStatusOf(status.status),
        scheduledAt: status.scheduledAt ? new Date(status.scheduledAt) : null,
        scheduledAtIndia: status.scheduledAtIndia ?? null,
        bufferPostId: status.bufferPostId ?? undefined,
        bufferStatus: status.bufferStatus ?? undefined,
        bufferChannelId: status.bufferChannelId ?? undefined,
        cloudinaryUrls: status.cloudinaryUrls ?? undefined,
        scheduleError: status.error ?? null
      }
    });
  } catch (error) {
    logger.error("Failed to sync schedule status to Postgres", {
      outputDir: key,
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

/** Also updates the caption stored in the DB index when the dashboard caption editor saves. Never throws. */
export async function updatePostCaption(outputDir: string, caption: string): Promise<void> {
  const key = relativeOutputDir(outputDir);
  try {
    await prisma.contentPost.update({ where: { outputDir: key }, data: { caption } });
  } catch (error) {
    logger.error("Failed to sync caption to Postgres", {
      outputDir: key,
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

/**
 * Deletes the DB row for a topic. Unlike the write-through helpers above this
 * DOES throw on failure — a delete request must not report success to the
 * caller (and remove files from disk) while the DB row silently survives.
 */
export async function deleteContentPost(outputDir: string): Promise<void> {
  const key = relativeOutputDir(outputDir);
  await prisma.contentPost.deleteMany({ where: { outputDir: key } });
}

/**
 * Titles + angles of recently generated posts, newest first. Fed into topic
 * ranking so each engine run avoids re-picking stories that were already
 * covered — this is what makes regeneration produce FRESH topics instead of
 * the same three every time. Returns [] on DB failure (freshness is a
 * nice-to-have; a dead DB must never block a generation run).
 */
export async function listRecentPostTitles(
  days = 14,
  limit = 60
): Promise<Array<{ title: string; angle: string | null }>> {
  try {
    const since = new Date(Date.now() - days * 86_400_000);
    return await prisma.contentPost.findMany({
      where: { createdAt: { gte: since } },
      select: { title: true, angle: true },
      orderBy: { createdAt: "desc" },
      take: limit
    });
  } catch (error) {
    logger.warn("Could not load recent post history for freshness ranking", {
      error: error instanceof Error ? error.message : String(error)
    });
    return [];
  }
}

export async function listDates(): Promise<string[]> {
  const rows = await prisma.contentPost.findMany({
    distinct: ["date"],
    select: { date: true },
    orderBy: { date: "desc" }
  });
  return rows.map((r) => r.date);
}
