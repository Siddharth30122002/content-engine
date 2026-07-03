import crypto from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { CarouselContent } from "../types/index.js";
import { config } from "../utils/config.js";
import { writeJson } from "../utils/fs.js";
import { logger } from "../utils/logger.js";

export interface ScheduleStatus {
  status: "scheduled" | "error";
  scheduledAt?: string;
  scheduledAtIndia?: string;
  bufferPostId?: string;
  bufferStatus?: string;
  bufferChannelId?: string;
  cloudinaryUrls?: string[];
  error?: string;
  updatedAt: string;
}

export interface ScheduleReadiness {
  ready: boolean;
  slidePaths: string[];
  error?: string;
}

export interface ScheduleCarouselInput {
  outputDir: string;
  scheduleLocalIndia: string;
}

const required = (value: string | undefined, name: string) => {
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
};

const parseIndiaDateTime = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
    throw new Error("Choose a valid schedule date and time.");
  }
  const date = new Date(`${value}:00+05:30`);
  if (Number.isNaN(date.getTime())) throw new Error("Choose a valid schedule date and time.");
  const normalized = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(date).replace(", ", "T");
  if (normalized !== value) throw new Error("Choose a valid schedule date and time.");
  if (date.getTime() <= Date.now() + 60_000) throw new Error("Schedule time must be at least 1 minute in the future.");
  return date;
};

const signCloudinaryParams = (params: Record<string, string>) => {
  const raw = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
  return crypto.createHash("sha1").update(`${raw}${required(config.CLOUDINARY_API_SECRET, "CLOUDINARY_API_SECRET")}`).digest("hex");
};

async function uploadSlideToCloudinary(filePath: string, publicId: string): Promise<string> {
  const cloudName = required(config.CLOUDINARY_CLOUD_NAME, "CLOUDINARY_CLOUD_NAME");
  const apiKey = required(config.CLOUDINARY_API_KEY, "CLOUDINARY_API_KEY");
  required(config.CLOUDINARY_API_SECRET, "CLOUDINARY_API_SECRET");

  const timestamp = Math.floor(Date.now() / 1000).toString();
  const params = {
    folder: config.CLOUDINARY_FOLDER,
    public_id: publicId,
    timestamp
  };

  const form = new FormData();
  const file = await readFile(filePath);
  form.set("file", new Blob([file], { type: "image/png" }), path.basename(filePath));
  form.set("api_key", apiKey);
  form.set("timestamp", timestamp);
  form.set("folder", params.folder);
  form.set("public_id", params.public_id);
  form.set("signature", signCloudinaryParams(params));

  const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`, {
    method: "POST",
    body: form
  });
  const data = await response.json().catch(() => ({})) as { secure_url?: string; error?: { message?: string } };
  if (!response.ok || !data.secure_url) {
    throw new Error(data.error?.message ?? `Cloudinary upload failed for ${path.basename(filePath)}.`);
  }
  return data.secure_url;
}

async function createBufferInstagramCarousel(caption: string, imageUrls: string[], dueAt: string) {
  const apiKey = required(config.BUFFER_API_KEY, "BUFFER_API_KEY");
  const channelId = required(config.BUFFER_INSTAGRAM_CHANNEL_ID, "BUFFER_INSTAGRAM_CHANNEL_ID");

  const query = `
    mutation ScheduleInstagramCarousel($input: CreatePostInput!) {
      createPost(input: $input) {
        ... on PostActionSuccess {
          post { id dueAt status }
        }
        ... on MutationError {
          message
        }
      }
    }
  `;

  const variables = {
    input: {
      text: caption,
      channelId,
      schedulingType: "automatic",
      mode: "customScheduled",
      dueAt,
      assets: imageUrls.map((url, index) => ({
        image: {
          url,
          metadata: {
            altText: `Finance carousel slide ${index + 1}`
          }
        }
      })),
      metadata: {
        instagram: {
          type: "post",
          shouldShareToFeed: true
        }
      },
      source: "finance-content-engine",
      aiAssisted: true
    }
  };

  const response = await fetch("https://api.buffer.com", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`
    },
    body: JSON.stringify({ query, variables })
  });
  const data = await response.json().catch(() => ({})) as {
    data?: { createPost?: { post?: { id?: string; status?: string }; message?: string } };
    errors?: { message?: string }[];
  };

  const result = data.data?.createPost;
  if (!response.ok || data.errors?.length || !result?.post?.id) {
    throw new Error(result?.message ?? data.errors?.[0]?.message ?? "Buffer scheduling failed.");
  }
  return { postId: result.post.id, status: result.post.status ?? "scheduled", channelId };
}

export async function getScheduleReadiness(outputDir: string): Promise<ScheduleReadiness> {
  try {
    const content = JSON.parse(await readFile(path.join(outputDir, "content.json"), "utf8")) as CarouselContent;
    const caption = await readFile(path.join(outputDir, "caption.txt"), "utf8");
    if (!caption.trim()) throw new Error("Caption is missing.");
    if (!Array.isArray(content.slides) || content.slides.length < 2 || content.slides.length > 10) {
      throw new Error("An Instagram carousel needs 2 to 10 slides.");
    }

    const slidePaths = content.slides.map((_, index) => path.join(outputDir, `slide-${index + 1}.png`));
    for (const slidePath of slidePaths) {
      const slideStat = await stat(slidePath);
      if (!slideStat.isFile() || slideStat.size === 0) {
        throw new Error(`${path.basename(slidePath)} is missing or empty.`);
      }
    }
    return { ready: true, slidePaths };
  } catch (error) {
    return {
      ready: false,
      slidePaths: [],
      error: error instanceof Error ? error.message : "Post is not ready to schedule."
    };
  }
}

export async function readScheduleStatus(outputDir: string): Promise<ScheduleStatus | undefined> {
  try {
    return JSON.parse(await readFile(path.join(outputDir, "schedule-status.json"), "utf8")) as ScheduleStatus;
  } catch {
    return undefined;
  }
}

export async function scheduleCarouselPost(input: ScheduleCarouselInput): Promise<ScheduleStatus> {
  const dueAtDate = parseIndiaDateTime(input.scheduleLocalIndia);
  const dueAt = dueAtDate.toISOString();

  try {
    const readiness = await getScheduleReadiness(input.outputDir);
    if (!readiness.ready) throw new Error(readiness.error ?? "Post is not ready to schedule.");
    const caption = await readFile(path.join(input.outputDir, "caption.txt"), "utf8");
    const topicSlug = path.basename(input.outputDir);
    const uploadBatchId = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
    const imageUrls: string[] = [];
    for (const [index, slidePath] of readiness.slidePaths.entries()) {
      imageUrls.push(
        await uploadSlideToCloudinary(slidePath, `${topicSlug}-${uploadBatchId}-slide-${index + 1}`)
      );
    }

    const buffer = await createBufferInstagramCarousel(caption.trim(), imageUrls, dueAt);
    const status: ScheduleStatus = {
      status: "scheduled",
      scheduledAt: dueAt,
      scheduledAtIndia: input.scheduleLocalIndia,
      bufferPostId: buffer.postId,
      bufferStatus: buffer.status,
      bufferChannelId: buffer.channelId,
      cloudinaryUrls: imageUrls,
      updatedAt: new Date().toISOString()
    };
    await writeJson(path.join(input.outputDir, "schedule-status.json"), status);
    logger.info("Carousel scheduled", { outputDir: input.outputDir, bufferPostId: buffer.postId });
    return status;
  } catch (error) {
    const status: ScheduleStatus = {
      status: "error",
      scheduledAt: dueAt,
      scheduledAtIndia: input.scheduleLocalIndia,
      error: error instanceof Error ? error.message : "Scheduling failed.",
      updatedAt: new Date().toISOString()
    };
    await writeJson(path.join(input.outputDir, "schedule-status.json"), status);
    throw error;
  }
}
