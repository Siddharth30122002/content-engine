import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import slugify from "slugify";

export const todayInIndia = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());

export const safeSlug = (value: string) =>
  slugify(value, { lower: true, strict: true, trim: true }).slice(0, 70) || "topic";

export async function ensureDir(dir: string) {
  await mkdir(dir, { recursive: true });
}

export async function writeJson(filePath: string, data: unknown) {
  await ensureDir(path.dirname(filePath));
  await writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}
