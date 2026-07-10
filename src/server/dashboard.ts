import { createReadStream } from "node:fs";
import { readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { ZipArchive, type ArchiverError } from "archiver";
import express from "express";
import cron from "node-cron";
import { regenerateCaption } from "../ai/regenerateCaption.js";
import { deleteContentPost, updatePostCaption } from "../db/contentPosts.js";
import { runEngine } from "../engine.js";
import {
  getScheduleReadiness,
  readScheduleStatus,
  reschedulePost,
  scheduleCarouselPost,
  type ScheduleStatus
} from "../publishing/scheduler.js";
import type { ElementBox, EditorState } from "../renderer/editableElements.js";
import { rerenderSlide, updateEditorStateSlide } from "../renderer/reRenderSlide.js";
import type { CarouselContent, EngineEvent, EngineRunResult, GeneratedTopic, RankedTopic } from "../types/index.js";
import { config } from "../utils/config.js";
import { writeJson } from "../utils/fs.js";
import { logger } from "../utils/logger.js";

// ── Types ────────────────────────────────────────────────────────────────────

interface DashboardTopic {
  title: string;
  folder: string;
  slides: string[];
  svgs: string[];
  contentUrl: string;
  captionUrl: string;
  captionApiUrl: string;
  caption: string;
  downloadUrl: string;
  editorUrl: string;
  scheduleUrl: string;
  rescheduleUrl: string;
  deleteUrl: string;
  canSchedule: boolean;
  canReschedule: boolean;
  schedule?: ScheduleStatus;
  scores?: Pick<RankedTopic, "score" | "virality" | "educationalValue" | "indianRelevance" | "saveSharePotential" | "angle" | "rationale">;
}

interface DashboardRun {
  runId: string;
  label: string;
  updatedAt: string;
  topics: DashboardTopic[];
  researchCount?: number;
}

interface DashboardDate {
  date: string;
  updatedAt: string;
  runs: DashboardRun[];
}

interface RunState {
  running: boolean;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
  events: EngineEvent[];
  lastResult?: EngineRunResult;
}

// ── State ────────────────────────────────────────────────────────────────────

const runState: RunState = { running: false, events: [] };
const schedulingPosts = new Set<string>();
const regeneratingCaptions = new Set<string>();
const deletingPosts = new Set<string>();

// ── Helpers ───────────────────────────────────────────────────────────────────

const esc = (v: string) =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const toUrlPath = (filePath: string) =>
  filePath.split(path.sep).map(encodeURIComponent).join("/");

async function cacheBustedUrl(filePath: string, urlPath: string): Promise<string> {
  try {
    const s = await stat(filePath);
    return `${urlPath}?v=${s.mtimeMs}`;
  } catch {
    return urlPath;
  }
}

const topicFromGenerated = async (item: GeneratedTopic, fallbackDate: string): Promise<DashboardTopic> => {
  const relativeParts = path.relative(config.OUTPUT_DIR, item.outputDir).split(path.sep).filter(Boolean);
  const [date = fallbackDate, maybeRunOrFolder, maybeFolder] = relativeParts;
  const runId  = maybeFolder ? maybeRunOrFolder : undefined;
  const folder = maybeFolder ?? maybeRunOrFolder ?? path.basename(item.outputDir);
  const outputParts  = [date, runId, folder].filter((p): p is string => Boolean(p));
  const downloadParts = outputParts;

  const slides = await Promise.all(
    item.slides.map((s) => cacheBustedUrl(s, `/output/${toUrlPath(path.relative(config.OUTPUT_DIR, s))}`))
  );
  const [schedule, readiness] = await Promise.all([
    readScheduleStatus(item.outputDir),
    getScheduleReadiness(item.outputDir)
  ]);
  const caption = (await readFile(path.join(item.outputDir, "caption.txt"), "utf8").catch(() => "")).trimEnd();

  return {
    title: item.topic.topic,
    folder,
    slides,
    svgs:   (item.svgs ?? []).map((s) => `/output/${toUrlPath(path.relative(config.OUTPUT_DIR, s))}`),
    contentUrl:  `/output/${outputParts.map(encodeURIComponent).join("/")}/content.json`,
    captionUrl:  `/output/${outputParts.map(encodeURIComponent).join("/")}/caption.txt`,
    captionApiUrl: `/api/caption/${outputParts.map(encodeURIComponent).join("/")}`,
    caption,
    downloadUrl: `/download/${downloadParts.map(encodeURIComponent).join("/")}`,
    editorUrl:   `/editor/${outputParts.map(encodeURIComponent).join("/")}`,
    scheduleUrl:   `/api/schedule/${outputParts.map(encodeURIComponent).join("/")}`,
    rescheduleUrl: `/api/reschedule/${outputParts.map(encodeURIComponent).join("/")}`,
    deleteUrl:     `/api/posts/${outputParts.map(encodeURIComponent).join("/")}`,
    canSchedule: readiness.ready && schedule?.status !== "scheduled",
    canReschedule: schedule?.status === "scheduled",
    schedule,
    scores: {
      score:             item.topic.score,
      virality:          item.topic.virality,
      educationalValue:  item.topic.educationalValue,
      indianRelevance:   item.topic.indianRelevance,
      saveSharePotential: item.topic.saveSharePotential,
      angle:             item.topic.angle,
      rationale:         item.topic.rationale
    }
  };
};

async function summaryToDashboardRun(summaryPath: string, date: string, runId: string, label: string): Promise<DashboardRun> {
  const fileStat = await stat(summaryPath);
  const summary = JSON.parse(await readFile(summaryPath, "utf8")) as EngineRunResult;
  return {
    runId,
    label,
    updatedAt: fileStat.mtime.toISOString(),
    researchCount: summary.researchCount,
    topics: await Promise.all((summary.generated ?? []).map((item) => topicFromGenerated(item, date)))
  };
}

async function listRuns(): Promise<DashboardDate[]> {
  try {
    const dates = await readdir(config.OUTPUT_DIR);
    const dateGroups: DashboardDate[] = [];

    for (const date of dates.sort().reverse()) {
      const dateDir = path.join(config.OUTPUT_DIR, date);
      const runs: DashboardRun[] = [];

      try {
        const ds = await stat(dateDir);
        if (!ds.isDirectory()) continue;
      } catch { continue; }

      try {
        runs.push(await summaryToDashboardRun(path.join(dateDir, "run-summary.json"), date, "legacy", "Earlier outputs"));
      } catch { /* old format */ }

      try {
        const entries = await readdir(dateDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          const summaryPath = path.join(dateDir, entry.name, "run-summary.json");
          try {
            runs.push(await summaryToDashboardRun(summaryPath, date, entry.name, entry.name));
          } catch { continue; }
        }
      } catch { continue; }

      runs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      if (runs.length) dateGroups.push({ date, updatedAt: runs[0].updatedAt, runs });
    }

    return dateGroups;
  } catch { return []; }
}

function safeOutputDir(date: string, runOrFolder: string, maybeFolder?: string) {
  const runId  = maybeFolder ? runOrFolder : undefined;
  const folder = maybeFolder ?? runOrFolder;
  if (
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date) ||
    (runId && !/^run-[a-z0-9-]+$/.test(runId)) ||
    !/^[a-z0-9-]+$/.test(folder)
  ) return undefined;
  const root   = path.resolve(config.OUTPUT_DIR);
  const target = path.resolve(config.OUTPUT_DIR, date, ...(runId ? [runId] : []), folder);
  return target.startsWith(root) ? target : undefined;
}

function resolveEditorTarget(req: express.Request) {
  const date   = String(req.params.date ?? "");
  const runId  = req.params.runId ? String(req.params.runId) : undefined;
  const folder = String(req.params.folder ?? "");
  const target = safeOutputDir(date, runId ?? folder, runId ? folder : undefined);
  const outputParts = [date, runId, folder].filter((p): p is string => Boolean(p));
  return { target, date, runId, folder, outputParts };
}

/** Text edits from the freeform editor also patch the underlying content.json so JSON/caption downloads stay in sync. */
function applyElementTextToContent(content: CarouselContent, slideIndex: number, elements: ElementBox[]) {
  const slide = content.slides[slideIndex];
  const byId = new Map(elements.map((e) => [e.id, e]));
  const textOf = (id: string) => {
    const el = byId.get(id);
    return el && !el.deleted && el.text !== undefined ? el.text : undefined;
  };

  const heading = textOf("heading"); if (heading !== undefined) slide.heading = heading;
  const body    = textOf("body");    if (body    !== undefined) slide.body    = body;
  const kicker  = textOf("kicker");  if (kicker  !== undefined) slide.eyebrow = kicker;
  const callout = textOf("callout"); if (callout !== undefined) slide.callout = callout;
  const stat    = textOf("statbox"); if (stat    !== undefined) slide.stat    = stat;

  const bulletEls = elements
    .filter((e) => e.id.startsWith("bullet-") && !e.deleted)
    .sort((a, b) => Number.parseInt(a.id.slice(7), 10) - Number.parseInt(b.id.slice(7), 10));
  if (bulletEls.length || slide.bullets?.length) {
    slide.bullets = bulletEls.map((e) => e.text ?? "");
  }
}

const formatCaption = (content: Pick<CarouselContent, "caption" | "cta" | "hashtags">) =>
  [content.caption?.trim(), content.cta?.trim(), content.hashtags?.join(" ").trim()]
    .filter(Boolean)
    .join("\n\n")
    .concat("\n");

// ── Dashboard HTML ────────────────────────────────────────────────────────────

function renderDashboard() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Finance Content Engine</title>
  <style>
    :root {
      --bg: #0f1117;
      --surface: #1a1d27;
      --surface2: #22263a;
      --border: rgba(255,255,255,0.08);
      --border-accent: rgba(255,255,255,0.14);
      --ink: #e8eaf0;
      --muted: #8b8fa8;
      --subtle: #5a5e72;
      --green: #22c55e;
      --green-dim: rgba(34,197,94,0.14);
      --gold: #f59e0b;
      --gold-dim: rgba(245,158,11,0.14);
      --blue: #3b82f6;
      --blue-dim: rgba(59,130,246,0.14);
      --red: #ef4444;
      --red-dim: rgba(239,68,68,0.14);
      --purple: #a855f7;
      --purple-dim: rgba(168,85,247,0.14);
      --radius: 10px;
      --radius-sm: 6px;
    }

    *, *::before, *::after { box-sizing: border-box; margin: 0; }

    body {
      background: var(--bg); color: var(--ink);
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, sans-serif;
      font-size: 14px; line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }

    /* ── HEADER ────────────────────────────────────────────────────────── */

    header {
      position: sticky; top: 0; z-index: 50;
      display: flex; align-items: center; justify-content: space-between; gap: 20px;
      padding: 0 28px;
      height: 64px;
      background: rgba(15,17,23,0.88);
      backdrop-filter: blur(16px) saturate(1.2);
      border-bottom: 1px solid var(--border);
    }

    .header-brand {
      display: flex; align-items: center; gap: 12px;
    }

    .brand-mark {
      display: grid; place-items: center;
      width: 36px; height: 36px;
      background: linear-gradient(135deg, #22c55e, #16a34a);
      border-radius: 8px;
      font-size: 18px; font-weight: 900; color: #fff;
    }

    .brand-name { font-size: 16px; font-weight: 700; color: var(--ink); }
    .brand-sub  { font-size: 12px; color: var(--muted); }

    .header-right { display: flex; align-items: center; gap: 10px; }

    .output-path {
      font-size: 12px; color: var(--muted);
      background: var(--surface); border: 1px solid var(--border);
      border-radius: var(--radius-sm); padding: 5px 10px;
      font-family: "SF Mono","Roboto Mono",ui-monospace,monospace;
    }

    /* ── STATUS PILL ───────────────────────────────────────────────────── */

    .status-pill {
      display: inline-flex; align-items: center; gap: 7px;
      padding: 5px 12px;
      border-radius: 999px; border: 1px solid transparent;
      font-size: 13px; font-weight: 650;
      white-space: nowrap;
    }

    .status-pill .dot {
      width: 8px; height: 8px; border-radius: 50%;
      flex-shrink: 0;
    }

    .status-pill.idle   { background: var(--green-dim); color: var(--green); border-color: rgba(34,197,94,0.22); }
    .status-pill.idle .dot { background: var(--green); }

    .status-pill.running { background: var(--gold-dim); color: var(--gold); border-color: rgba(245,158,11,0.22); }
    .status-pill.running .dot { background: var(--gold); animation: pulse 1.2s ease-in-out infinite; }

    .status-pill.error  { background: var(--red-dim); color: var(--red); border-color: rgba(239,68,68,0.22); }
    .status-pill.error .dot  { background: var(--red); }

    @keyframes pulse { 0%,100% { opacity:1; transform:scale(1); } 50% { opacity:0.5; transform:scale(0.85); } }

    /* ── BUTTONS ───────────────────────────────────────────────────────── */

    .btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 7px;
      padding: 9px 18px; border: none; border-radius: var(--radius-sm);
      font-size: 14px; font-weight: 700; cursor: pointer;
      transition: opacity 0.15s, transform 0.1s;
      white-space: nowrap; text-decoration: none;
    }

    .btn:active { transform: scale(0.97); }
    .btn:disabled { opacity: 0.45; cursor: not-allowed; pointer-events: none; }

    .btn-primary { background: var(--green); color: #fff; }
    .btn-primary:hover { opacity: 0.9; }

    .btn-ghost {
      background: var(--surface2); color: var(--ink);
      border: 1px solid var(--border-accent);
    }

    .btn-ghost:hover { background: rgba(255,255,255,0.08); }

    .btn-danger { background: rgba(239,68,68,0.14); color: var(--red); border: 1px solid rgba(239,68,68,0.3); }
    .btn-danger:hover { background: rgba(239,68,68,0.22); }

    .btn-icon {
      padding: 7px; background: var(--surface2);
      border: 1px solid var(--border-accent);
      border-radius: var(--radius-sm);
      color: var(--muted); cursor: pointer;
      transition: color 0.15s, background 0.15s;
    }

    .btn-icon:hover { background: rgba(255,255,255,0.1); color: var(--ink); }

    /* ── LAYOUT ────────────────────────────────────────────────────────── */

    main {
      max-width: 1280px; margin: 0 auto;
      padding: 28px 28px 64px;
      display: grid; gap: 28px;
    }

    /* ── PANELS ────────────────────────────────────────────────────────── */

    .panel {
      background: var(--surface); border: 1px solid var(--border);
      border-radius: var(--radius); overflow: hidden;
    }

    .panel-header {
      display: flex; align-items: center; justify-content: space-between; gap: 16px;
      padding: 16px 20px;
      border-bottom: 1px solid var(--border);
    }

    .panel-title {
      font-size: 13px; font-weight: 700; color: var(--muted);
      text-transform: uppercase; letter-spacing: 0.06em;
    }

    .panel-body { padding: 20px; }

    /* ── RUN CONTROLS ──────────────────────────────────────────────────── */

    .run-controls {
      display: grid;
      grid-template-columns: 1fr 360px;
      gap: 20px;
      align-items: start;
    }

    .event-feed {
      display: flex; flex-direction: column-reverse; gap: 6px;
      max-height: 220px; overflow-y: auto;
      padding-right: 4px;
    }

    .event-feed::-webkit-scrollbar { width: 4px; }
    .event-feed::-webkit-scrollbar-track { background: transparent; }
    .event-feed::-webkit-scrollbar-thumb { background: var(--border-accent); border-radius: 99px; }

    .event-row {
      display: grid;
      grid-template-columns: 76px 100px 1fr;
      gap: 10px;
      padding: 8px 0;
      border-bottom: 1px solid var(--border);
      font-size: 13px; color: var(--muted);
    }

    .event-row:last-child { border-bottom: none; }
    .event-stage { color: var(--ink); font-weight: 700; }
    .event-empty { color: var(--subtle); font-style: italic; }

    .run-meta { display: flex; flex-direction: column; gap: 14px; }
    .run-meta-stat { display: flex; flex-direction: column; gap: 3px; }
    .run-meta-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--subtle); }
    .run-meta-value { font-size: 22px; font-weight: 800; color: var(--ink); }

    .divider { height: 1px; background: var(--border); }

    /* ── DATE GROUP ────────────────────────────────────────────────────── */

    .date-group { display: grid; gap: 0; }
    .date-header {
      display: flex; align-items: center; justify-content: space-between; gap: 16px;
      padding: 16px 20px;
      border-bottom: 1px solid var(--border);
      cursor: pointer;
    }

    .date-header:hover { background: rgba(255,255,255,0.02); }

    .date-label { font-size: 18px; font-weight: 800; }
    .date-meta  { font-size: 13px; color: var(--muted); }

    .date-body { padding: 0; }

    /* ── RUN GROUP ─────────────────────────────────────────────────────── */

    .run-group { border-top: 1px solid var(--border); }
    .run-group:first-child { border-top: none; }

    .run-header {
      display: flex; align-items: center; justify-content: space-between; gap: 16px;
      padding: 12px 20px;
      background: rgba(255,255,255,0.02);
    }

    .run-id   { font-size: 12px; font-family: "SF Mono","Roboto Mono",ui-monospace,monospace; color: var(--green); }
    .run-time { font-size: 12px; color: var(--subtle); }
    .run-badge {
      display: inline-flex; align-items: center; gap: 5px;
      padding: 3px 8px; border-radius: 99px;
      font-size: 11px; font-weight: 700;
      background: var(--green-dim); color: var(--green);
    }

    /* ── TOPIC CARD ────────────────────────────────────────────────────── */

    .topic-card {
      border-top: 1px solid var(--border);
      padding: 20px;
    }

    .topic-top {
      display: flex; align-items: flex-start; justify-content: space-between;
      gap: 16px; margin-bottom: 16px;
    }

    .topic-title { font-size: 17px; font-weight: 800; line-height: 1.3; max-width: 600px; }
    .topic-angle { font-size: 13px; color: var(--muted); margin-top: 4px; max-width: 580px; }

    .topic-actions { display: flex; gap: 8px; flex-shrink: 0; }

    .schedule-line {
      display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
      margin-bottom: 14px;
    }

    .schedule-badge {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 5px 10px; border-radius: 99px;
      font-size: 12px; font-weight: 800;
      border: 1px solid var(--border-accent);
    }

    .schedule-badge.scheduled { background: var(--green-dim); color: var(--green); border-color: rgba(34,197,94,0.28); }
    .schedule-badge.error { background: var(--red-dim); color: var(--red); border-color: rgba(239,68,68,0.28); }
    .schedule-badge.ready { background: var(--blue-dim); color: var(--blue); border-color: rgba(59,130,246,0.28); }

    /* ── SCORE BADGES ──────────────────────────────────────────────────── */

    .scores {
      display: flex; flex-wrap: wrap; gap: 8px;
      margin-bottom: 16px;
    }

    .score-badge {
      display: inline-flex; align-items: center; gap: 5px;
      padding: 4px 10px; border-radius: 99px;
      font-size: 12px; font-weight: 700;
    }

    .score-badge.total   { background: var(--gold-dim);   color: var(--gold); }
    .score-badge.viral   { background: var(--red-dim);    color: var(--red); }
    .score-badge.edu     { background: var(--blue-dim);   color: var(--blue); }
    .score-badge.india   { background: var(--green-dim);  color: var(--green); }
    .score-badge.save    { background: var(--purple-dim); color: var(--purple); }

    .score-dot {
      width: 6px; height: 6px; border-radius: 50%;
      background: currentColor; flex-shrink: 0;
    }

    /* ── CAPTION EDITOR ────────────────────────────────────────────────── */

    .caption-editor {
      display: grid; gap: 8px;
      margin: 14px 0 16px;
      padding: 14px;
      border: 1px solid var(--border-accent);
      border-radius: var(--radius-sm);
      background: rgba(255,255,255,0.025);
    }

    .caption-editor-head {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
    }

    .caption-editor-label {
      font-size: 12px; font-weight: 800; color: var(--muted);
      text-transform: uppercase; letter-spacing: 0.06em;
    }

    .caption-editor-actions { display: flex; flex-wrap: wrap; gap: 8px; }

    .caption-editor textarea {
      display: block; width: 100%; min-height: 170px; max-height: 360px;
      resize: vertical; padding: 12px;
      border: 1px solid var(--border-accent);
      border-radius: var(--radius-sm);
      background: var(--surface2); color: var(--ink);
      font: inherit; line-height: 1.55;
    }

    .caption-editor textarea:focus {
      outline: none; border-color: var(--green);
      box-shadow: 0 0 0 2px var(--green-dim);
    }

    .caption-editor-meta {
      display: flex; justify-content: space-between; gap: 12px;
      min-height: 18px; color: var(--subtle); font-size: 12px;
    }

    .caption-editor-meta .error { color: var(--red); }

    /* ── SLIDE GRID ────────────────────────────────────────────────────── */

    .slide-grid {
      display: grid;
      grid-template-columns: repeat(7, 1fr);
      gap: 8px;
      margin-top: 16px;
    }

    .slide-thumb {
      position: relative;
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      overflow: hidden;
      background: var(--surface2);
      cursor: pointer;
      transition: border-color 0.15s, transform 0.1s;
    }

    .slide-thumb:hover { border-color: var(--green); transform: scale(1.02); }

    .slide-thumb img {
      display: block; width: 100%;
      aspect-ratio: 4/5; object-fit: cover;
    }

    .slide-thumb-bar {
      position: absolute; bottom: 0; left: 0; right: 0;
      display: flex; align-items: center; justify-content: space-between;
      padding: 4px 5px;
      background: linear-gradient(transparent, rgba(0,0,0,0.55));
    }

    .slide-num {
      font-size: 10px; font-weight: 800;
      color: rgba(255,255,255,0.8);
      text-shadow: 0 1px 3px rgba(0,0,0,0.9);
    }

    .slide-svg-dl {
      font-size: 9px; font-weight: 800; letter-spacing: 0.04em;
      color: var(--green); background: rgba(34,197,94,0.18);
      border: 1px solid rgba(34,197,94,0.4);
      border-radius: 3px; padding: 1px 4px;
      text-decoration: none; line-height: 1.4;
      transition: background 0.15s;
    }

    .slide-svg-dl:hover { background: rgba(34,197,94,0.32); }

    .slide-thumb img[loading="lazy"] {
      background: var(--surface2);
    }

    /* ── LIGHTBOX ──────────────────────────────────────────────────────── */

    .lightbox {
      display: none; position: fixed; inset: 0; z-index: 9999;
      background: rgba(0,0,0,0.86);
      align-items: center; justify-content: center;
      padding: 32px;
    }

    .lightbox.open { display: flex; }

    .lightbox-img {
      max-height: 90vh; max-width: 90vw;
      border-radius: var(--radius);
      box-shadow: 0 40px 80px rgba(0,0,0,0.6);
    }

    .lightbox-close {
      position: absolute; top: 20px; right: 20px;
      background: rgba(255,255,255,0.1);
      border: none; border-radius: 99px;
      padding: 10px 14px;
      font-size: 18px; color: #fff;
      cursor: pointer; line-height: 1;
    }

    /* ── SCHEDULE MODAL ───────────────────────────────────────────────── */

    .modal {
      display: none; position: fixed; inset: 0; z-index: 9998;
      background: rgba(0,0,0,0.72);
      align-items: center; justify-content: center;
      padding: 20px;
    }

    .modal.open { display: flex; }

    .modal-card {
      width: min(440px, 100%);
      background: var(--surface);
      border: 1px solid var(--border-accent);
      border-radius: var(--radius);
      box-shadow: 0 30px 80px rgba(0,0,0,0.48);
      overflow: hidden;
    }

    .modal-head {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: 16px 18px; border-bottom: 1px solid var(--border);
    }

    .modal-title { font-size: 15px; font-weight: 850; }
    .modal-body { padding: 18px; display: grid; gap: 14px; }
    .modal-topic { color: var(--muted); font-size: 13px; line-height: 1.45; }
    .modal-field { display: grid; gap: 6px; }
    .modal-field label { font-size: 12px; font-weight: 800; color: var(--subtle); text-transform: uppercase; letter-spacing: 0.06em; }
    .modal-field input {
      width: 100%; padding: 10px 11px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-accent);
      background: var(--surface2); color: var(--ink);
      font: inherit;
    }
    .modal-help { color: var(--subtle); font-size: 12px; }
    .modal-error { display: none; color: var(--red); font-size: 13px; font-weight: 700; }
    .modal-error.show { display: block; }
    .modal-actions {
      display: flex; justify-content: flex-end; gap: 8px;
      padding: 14px 18px; border-top: 1px solid var(--border);
    }

    /* ── EMPTY STATE ───────────────────────────────────────────────────── */

    .empty {
      display: flex; flex-direction: column; align-items: center; gap: 12px;
      padding: 48px 24px; text-align: center;
    }

    .empty-icon { font-size: 48px; opacity: 0.4; }
    .empty-title { font-size: 18px; font-weight: 700; color: var(--muted); }
    .empty-sub { font-size: 14px; color: var(--subtle); max-width: 320px; }

    /* ── TOAST ─────────────────────────────────────────────────────────── */

    .toast {
      position: fixed; bottom: 28px; left: 50%; transform: translateX(-50%) translateY(8px);
      background: #fff; color: #111;
      padding: 10px 20px; border-radius: 99px;
      font-size: 14px; font-weight: 700;
      box-shadow: 0 8px 32px rgba(0,0,0,0.3);
      opacity: 0; transition: opacity 0.2s, transform 0.2s;
      pointer-events: none; z-index: 10000;
    }

    .toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }

    /* ── RESPONSIVE ────────────────────────────────────────────────────── */

    @media (max-width: 900px) {
      .run-controls { grid-template-columns: 1fr; }
      .slide-grid { grid-template-columns: repeat(4, 1fr); }
    }

    @media (max-width: 640px) {
      header { padding: 0 16px; }
      main { padding: 16px; }
      .output-path { display: none; }
      .topic-top { flex-direction: column; }
      .topic-actions { width: 100%; flex-wrap: wrap; }
      .slide-grid { grid-template-columns: repeat(3, 1fr); }
    }
  </style>
</head>
<body>

<!-- HEADER -->
<header>
  <div class="header-brand">
    <div class="brand-mark">₹</div>
    <div>
      <div class="brand-name">Finance Content Engine</div>
      <div class="brand-sub">AI-powered Indian finance carousels</div>
    </div>
  </div>
  <div class="header-right">
    <span class="output-path">${esc(config.OUTPUT_DIR)}</span>
    <span id="statusPill" class="status-pill idle"><span class="dot"></span><span id="statusText">Idle</span></span>
    <button id="runBtn" class="btn btn-primary" type="button">
      <svg width="15" height="15" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5"><polygon points="5 3 19 12 5 21 5 3"/></svg>
      Run engine
    </button>
  </div>
</header>

<!-- MAIN -->
<main>
  <!-- Run controls + status -->
  <div class="panel">
    <div class="panel-header">
      <span class="panel-title">Engine status</span>
      <span id="autoRefreshIndicator" style="font-size:12px;color:var(--subtle)">Auto-refresh every 2.5s</span>
    </div>
    <div class="panel-body">
      <div class="run-controls">
        <div>
          <div id="eventFeed" class="event-feed">
            <p class="event-empty">No active run yet — click <strong>Run engine</strong> to start.</p>
          </div>
        </div>
        <div class="run-meta">
          <div class="run-meta-stat">
            <span class="run-meta-label">Last run finished</span>
            <span class="run-meta-value" id="lastFinished">—</span>
          </div>
          <div class="divider"></div>
          <div class="run-meta-stat">
            <span class="run-meta-label">Research signals</span>
            <span class="run-meta-value" id="researchCount">—</span>
          </div>
          <div class="divider"></div>
          <div class="run-meta-stat">
            <span class="run-meta-label">Topics generated</span>
            <span class="run-meta-value" id="topicsCount">—</span>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- Run history -->
  <div class="panel" style="margin-bottom:16px">
    <div class="panel-body" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
      <label for="dateFilter" style="font-size:13px;font-weight:700;color:var(--subtle)">Filter by date</label>
      <select id="dateFilter" class="btn btn-ghost" style="min-width:180px"></select>
      <span id="dateFilterCount" style="font-size:12px;color:var(--subtle)"></span>
    </div>
  </div>
  <div id="runsContainer"></div>
</main>

<!-- LIGHTBOX -->
<div id="lightbox" class="lightbox" role="dialog">
  <button class="lightbox-close" id="lightboxClose">✕</button>
  <img id="lightboxImg" class="lightbox-img" src="" alt="Slide preview" />
</div>

<!-- SCHEDULE MODAL -->
<div id="scheduleModal" class="modal" role="dialog" aria-modal="true">
  <div class="modal-card">
    <div class="modal-head">
      <div class="modal-title">Schedule Instagram carousel</div>
      <button class="btn-icon" id="scheduleClose" type="button" aria-label="Close">✕</button>
    </div>
    <form id="scheduleForm">
      <div class="modal-body">
        <div id="scheduleTopic" class="modal-topic"></div>
        <div class="modal-field">
          <label for="scheduleTime">India time</label>
          <input id="scheduleTime" name="scheduleTime" type="datetime-local" required />
          <div class="modal-help">Slides upload to Cloudinary in order, then Buffer schedules the carousel with the same order.</div>
        </div>
        <div id="scheduleError" class="modal-error"></div>
      </div>
      <div class="modal-actions">
        <button class="btn btn-ghost" id="scheduleCancel" type="button">Cancel</button>
        <button class="btn btn-primary" id="scheduleSubmit" type="submit">Schedule</button>
      </div>
    </form>
  </div>
</div>

<!-- TOAST -->
<div id="toast" class="toast"></div>

<script>
  // ── Utils ──────────────────────────────────────────────────────────────────

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];

  function esc(v) {
    return String(v)
      .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
  }

  function formatTime(iso) {
    if (!iso) return "—";
    return new Date(iso).toLocaleTimeString([], { hour:"2-digit", minute:"2-digit", second:"2-digit" });
  }

  function timeAgo(iso) {
    if (!iso) return "";
    const diff = Date.now() - new Date(iso).getTime();
    const s = Math.floor(diff / 1000);
    if (s < 60) return \`\${s}s ago\`;
    const m = Math.floor(s / 60);
    if (m < 60) return \`\${m}m ago\`;
    const h = Math.floor(m / 60);
    if (h < 24) return \`\${h}h ago\`;
    return new Date(iso).toLocaleDateString();
  }

  let toastTimer;
  function showToast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2200);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      showToast("Copied to clipboard!");
    } catch {
      showToast("Copy failed — try selecting manually.");
    }
  }

  // ── Lightbox ───────────────────────────────────────────────────────────────

  const lightbox = $("#lightbox");
  const lightboxImg = $("#lightboxImg");

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") lightbox.classList.remove("open");
  });

  lightbox.addEventListener("click", (e) => {
    if (e.target === lightbox) lightbox.classList.remove("open");
  });

  $("#lightboxClose").addEventListener("click", () => lightbox.classList.remove("open"));

  function openLightbox(src) {
    lightboxImg.src = src;
    lightbox.classList.add("open");
  }

  // ── Status rendering ───────────────────────────────────────────────────────

  const runBtn   = $("#runBtn");
  const statusPill = $("#statusPill");
  const statusText = $("#statusText");

  function renderStatus(state) {
    const cls = state.error ? "error" : state.running ? "running" : "idle";
    const txt = state.error ? "Failed" : state.running ? "Running" : "Idle";
    statusPill.className = \`status-pill \${cls}\`;
    statusText.textContent = txt;
    runBtn.disabled = state.running;
    runBtn.innerHTML = state.running
      ? \`<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="4" height="12"/><rect x="14" y="6" width="4" height="12"/></svg> Running...\`
      : \`<svg width="15" height="15" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5"><polygon points="5 3 19 12 5 21 5 3"/></svg> Run engine\`;

    // Meta stats
    const last = state.lastResult;
    if (last) {
      $("#lastFinished").textContent = timeAgo(last.finishedAt);
      $("#researchCount").textContent = last.researchCount ?? "—";
      $("#topicsCount").textContent = last.generated?.length ?? "—";
    }

    // Event feed
    const feed = $("#eventFeed");
    if (state.events?.length) {
      feed.innerHTML = state.events.slice().reverse().map((ev) => \`
        <div class="event-row">
          <span>\${esc(formatTime(ev.time))}</span>
          <span class="event-stage">\${esc(ev.stage)}</span>
          <span>\${esc(ev.topic ? ev.topic + ": " + ev.message : ev.message)}</span>
        </div>
      \`).join("");
    } else if (!state.running && !state.error) {
      feed.innerHTML = '<p class="event-empty">No active run yet — click <strong>Run engine</strong> to start.</p>';
    }
  }

  // ── Score badge helper ─────────────────────────────────────────────────────

  function scoreBadges(scores) {
    if (!scores) return "";
    return \`
      <div class="scores">
        <span class="score-badge total"><span class="score-dot"></span>Score \${scores.score}</span>
        <span class="score-badge viral"><span class="score-dot"></span>Viral \${scores.virality}</span>
        <span class="score-badge edu"><span class="score-dot"></span>Educational \${scores.educationalValue}</span>
        <span class="score-badge india"><span class="score-dot"></span>India \${scores.indianRelevance}</span>
        <span class="score-badge save"><span class="score-dot"></span>Save potential \${scores.saveSharePotential}</span>
      </div>
    \`;
  }

  function formatIndiaSchedule(value) {
    if (!value) return "";
    const [datePart, timePart] = String(value).split("T");
    if (!datePart || !timePart) return value;
    return \`\${datePart} \${timePart} IST\`;
  }

  function scheduleBadge(schedule) {
    if (!schedule) return '<span class="schedule-badge ready">Ready to schedule</span>';
    if (schedule.status === "scheduled") {
      return \`<span class="schedule-badge scheduled">Scheduled · \${esc(formatIndiaSchedule(schedule.scheduledAtIndia))}</span>\`;
    }
    return \`<span class="schedule-badge error">Schedule failed\${schedule.error ? " · " + esc(schedule.error) : ""}</span>\`;
  }

  // ── Runs rendering ─────────────────────────────────────────────────────────

  let lastRunsKey = "";
  const captionCache = {};
  let activeSchedule = null;

  function renderRuns(dates) {
    const key = JSON.stringify(dates);
    if (key === lastRunsKey) return;
    lastRunsKey = key;

    const container = $("#runsContainer");

    if (!dates.length) {
      container.innerHTML = \`
        <div class="panel">
          <div class="empty">
            <div class="empty-icon">📊</div>
            <div class="empty-title">No carousels generated yet</div>
            <div class="empty-sub">Click <strong>Run engine</strong> in the header to research trending topics and generate your first batch.</div>
          </div>
        </div>
      \`;
      return;
    }

    container.innerHTML = dates.map((dg) => \`
      <div class="panel date-group">
        <div class="date-header" onclick="this.closest('.date-group').querySelector('.date-body').classList.toggle('hidden')">
          <div>
            <span class="date-label">\${esc(dg.date)}</span>
          </div>
          <div style="display:flex;align-items:center;gap:12px">
            <span class="date-meta">\${timeAgo(dg.updatedAt)}</span>
            <span style="color:var(--subtle);font-size:18px">⌄</span>
          </div>
        </div>
        <div class="date-body">
          \${dg.runs.map((run) => \`
            <div class="run-group">
              <div class="run-header">
                <div style="display:flex;align-items:center;gap:10px">
                  <span class="run-id">\${esc(run.runId === "legacy" ? "Earlier outputs" : run.runId)}</span>
                  \${run.researchCount ? \`<span class="run-badge">📡 \${run.researchCount} signals</span>\` : ""}
                </div>
                <span class="run-time">\${new Date(run.updatedAt).toLocaleString()}</span>
              </div>
              \${run.topics.map((topic) => \`
                <div class="topic-card">
                  <div class="topic-top">
                    <div>
                      <div class="topic-title">\${esc(topic.title)}</div>
                      \${topic.scores?.angle ? \`<div class="topic-angle">\${esc(topic.scores.angle)}</div>\` : ""}
                    </div>
                    <div class="topic-actions">
                      \${topic.canSchedule ? \`
                        <button class="btn btn-primary schedule-btn" type="button" data-url="\${esc(topic.scheduleUrl)}" data-title="\${esc(topic.title)}">
                          <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="M12 14v4M10 16h4"/></svg>
                          Schedule
                        </button>
                      \` : ""}
                      \${topic.canReschedule ? \`
                        <button class="btn btn-ghost reschedule-btn" type="button" data-url="\${esc(topic.rescheduleUrl)}" data-title="\${esc(topic.title)}" data-prefill="\${esc(topic.schedule?.scheduledAtIndia ?? "")}">
                          <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>
                          Reschedule
                        </button>
                      \` : ""}
                      <a class="btn btn-ghost" href="\${topic.editorUrl}">
                        <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>
                        Edit
                      </a>
                      <a class="btn btn-primary" href="\${topic.downloadUrl}" download>
                        <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                        ZIP
                      </a>
                      <button class="btn btn-ghost" onclick="copyCaption('\${topic.captionUrl}', this)">
                        <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                        Caption
                      </button>
                      <a class="btn btn-ghost" href="\${topic.contentUrl}" target="_blank" rel="noopener">
                        <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                        JSON
                      </a>
                      <button class="btn btn-danger delete-btn" type="button" data-url="\${esc(topic.deleteUrl)}" data-title="\${esc(topic.title)}">
                        <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                        Delete
                      </button>
                    </div>
                  </div>
                  <div class="caption-editor" data-caption-editor data-api-url="\${esc(topic.captionApiUrl)}">
                    <div class="caption-editor-head">
                      <span class="caption-editor-label">Caption</span>
                      <div class="caption-editor-actions">
                        <button class="btn btn-ghost caption-copy-btn" type="button">Copy</button>
                        <button class="btn btn-ghost caption-regenerate-btn" type="button" \${topic.schedule?.status === "scheduled" ? "disabled" : ""}>Regenerate with AI</button>
                        <button class="btn btn-primary caption-save-btn" type="button" \${topic.schedule?.status === "scheduled" ? "disabled" : ""}>Save caption</button>
                      </div>
                    </div>
                    <textarea class="caption-textarea" maxlength="2200" aria-label="Instagram caption" \${topic.schedule?.status === "scheduled" ? "readonly" : ""}>\${esc(topic.caption)}</textarea>
                    <div class="caption-editor-meta">
                      <span class="caption-message">\${topic.schedule?.status === "scheduled" ? "Locked because this post is already scheduled in Buffer." : ""}</span>
                      <span class="caption-count">\${topic.caption.length} / 2200</span>
                    </div>
                  </div>
                  <div class="schedule-line">\${scheduleBadge(topic.schedule)}</div>
                  \${scoreBadges(topic.scores)}
                  <div class="slide-grid">
                    \${topic.slides.map((slide, i) => \`
                      <div class="slide-thumb" onclick="openLightbox('\${slide}')">
                        <img src="\${slide}" alt="Slide \${i + 1}" loading="lazy" />
                        <div class="slide-thumb-bar">
                          <span class="slide-num">\${i + 1}</span>
                          \${topic.svgs?.[i] ? \`<a class="slide-svg-dl" href="\${topic.svgs[i]}" download title="Download SVG">SVG</a>\` : ""}
                        </div>
                      </div>
                    \`).join("")}
                  </div>
                </div>
              \`).join("")}
            </div>
          \`).join("")}
        </div>
      </div>
    \`).join("");
  }

  // ── Scheduling ─────────────────────────────────────────────────────────────

  const scheduleModal = $("#scheduleModal");
  const scheduleForm = $("#scheduleForm");
  const scheduleTime = $("#scheduleTime");
  const scheduleTopic = $("#scheduleTopic");
  const scheduleSubmit = $("#scheduleSubmit");
  const scheduleError = $("#scheduleError");

  function indiaDatetimeInputValue(offsetMinutes = 10) {
    const indiaNow = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
    indiaNow.setMinutes(indiaNow.getMinutes() + offsetMinutes);
    indiaNow.setSeconds(0, 0);
    const pad = (n) => String(n).padStart(2, "0");
    return \`\${indiaNow.getFullYear()}-\${pad(indiaNow.getMonth() + 1)}-\${pad(indiaNow.getDate())}T\${pad(indiaNow.getHours())}:\${pad(indiaNow.getMinutes())}\`;
  }

  function closeScheduleModal() {
    scheduleModal.classList.remove("open");
    activeSchedule = null;
    scheduleError.classList.remove("show");
    scheduleError.textContent = "";
  }

  function openScheduleModal(url, title, opts = {}) {
    activeSchedule = { url, title, actionLabel: opts.actionLabel || "Schedule" };
    scheduleTopic.textContent = title;
    scheduleTime.value = opts.prefill || indiaDatetimeInputValue();
    scheduleTime.min = indiaDatetimeInputValue(1);
    scheduleSubmit.disabled = false;
    scheduleSubmit.textContent = activeSchedule.actionLabel;
    scheduleError.classList.remove("show");
    scheduleError.textContent = "";
    scheduleModal.classList.add("open");
    scheduleTime.focus();
  }

  $("#runsContainer").addEventListener("click", (event) => {
    const scheduleBtn = event.target.closest(".schedule-btn");
    if (scheduleBtn) { openScheduleModal(scheduleBtn.dataset.url, scheduleBtn.dataset.title); return; }

    const rescheduleBtn = event.target.closest(".reschedule-btn");
    if (rescheduleBtn) {
      openScheduleModal(rescheduleBtn.dataset.url, rescheduleBtn.dataset.title, {
        prefill: rescheduleBtn.dataset.prefill || undefined,
        actionLabel: "Reschedule"
      });
      return;
    }

    const deleteBtn = event.target.closest(".delete-btn");
    if (deleteBtn) { handleDelete(deleteBtn); return; }
  });

  async function handleDelete(btn) {
    const title = btn.dataset.title;
    if (!confirm(\`Delete "\${title}"? This permanently removes its images and data from disk and the database. This cannot be undone.\`)) return;

    const orig = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = "Deleting...";
    try {
      const response = await fetch(btn.dataset.url, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "Delete failed.");
      lastRunsKey = "";
      showToast("Post deleted.");
      await refresh();
    } catch (error) {
      showToast(error.message || "Delete failed.");
      btn.disabled = false;
      btn.innerHTML = orig;
    }
  }

  $("#scheduleClose").addEventListener("click", closeScheduleModal);
  $("#scheduleCancel").addEventListener("click", closeScheduleModal);
  scheduleModal.addEventListener("click", (event) => {
    if (event.target === scheduleModal) closeScheduleModal();
  });

  scheduleForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!activeSchedule) return;
    const isReschedule = activeSchedule.actionLabel === "Reschedule";
    scheduleSubmit.disabled = true;
    scheduleSubmit.textContent = isReschedule ? "Rescheduling..." : "Scheduling...";
    scheduleError.classList.remove("show");

    try {
      const response = await fetch(activeSchedule.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduleLocalIndia: scheduleTime.value })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || (isReschedule ? "Reschedule failed." : "Scheduling failed."));
      closeScheduleModal();
      lastRunsKey = "";
      showToast(isReschedule ? "Post rescheduled in Buffer." : "Post scheduled in Buffer.");
      await refresh();
    } catch (error) {
      scheduleError.textContent = error.message || (isReschedule ? "Reschedule failed." : "Scheduling failed.");
      scheduleError.classList.add("show");
    } finally {
      scheduleSubmit.disabled = false;
      scheduleSubmit.textContent = activeSchedule?.actionLabel || "Schedule";
    }
  });

  // ── Copy caption ───────────────────────────────────────────────────────────

  async function copyCaption(captionUrl, btn) {
    const orig = btn.innerHTML;
    try {
      btn.disabled = true;
      let text = captionCache[captionUrl];
      if (!text) {
        const resp = await fetch(captionUrl);
        if (!resp.ok) throw new Error("fetch failed");
        text = await resp.text();
        captionCache[captionUrl] = text;
      }
      await copyText(text);
    } catch {
      showToast("Could not load caption.");
    } finally {
      btn.disabled = false;
      btn.innerHTML = orig;
    }
  }

  // ── Caption editing ─────────────────────────────────────────────────────────

  $("#runsContainer").addEventListener("input", (event) => {
    const textarea = event.target.closest(".caption-textarea");
    if (!textarea) return;
    const editor = textarea.closest("[data-caption-editor]");
    editor.querySelector(".caption-count").textContent = \`\${textarea.value.length} / 2200\`;
    editor.querySelector(".caption-message").textContent = "";
    textarea.dataset.dirty = "true";
  });

  $("#runsContainer").addEventListener("click", async (event) => {
    const button = event.target.closest(".caption-copy-btn, .caption-save-btn, .caption-regenerate-btn");
    if (!button) return;

    const editor = button.closest("[data-caption-editor]");
    const textarea = editor.querySelector(".caption-textarea");
    const message = editor.querySelector(".caption-message");
    const buttons = [...editor.querySelectorAll("button")];

    if (button.classList.contains("caption-copy-btn")) {
      await copyText(textarea.value);
      return;
    }

    const regenerate = button.classList.contains("caption-regenerate-btn");
    const originalText = button.textContent;
    buttons.forEach((item) => { item.disabled = true; });
    button.textContent = regenerate ? "Regenerating..." : "Saving...";
    message.className = "caption-message";
    message.textContent = "";

    try {
      const response = await fetch(editor.dataset.apiUrl + (regenerate ? "/regenerate" : ""), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: regenerate ? undefined : JSON.stringify({ caption: textarea.value })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "Caption update failed.");

      textarea.value = data.caption;
      textarea.dataset.dirty = "false";
      editor.querySelector(".caption-count").textContent = \`\${data.caption.length} / 2200\`;
      captionCache[data.captionUrl] = data.caption;
      message.textContent = regenerate ? "AI caption generated and saved." : "Caption saved.";
      lastRunsKey = "";
      await refresh();
    } catch (error) {
      message.className = "caption-message error";
      message.textContent = error.message || "Caption update failed.";
    } finally {
      buttons.forEach((item) => { item.disabled = false; });
      button.textContent = originalText;
    }
  });

  // ── Date filter ────────────────────────────────────────────────────────────

  let allDates = [];
  let selectedDateFilter = "all";
  const dateFilterSelect = $("#dateFilter");
  const dateFilterCount = $("#dateFilterCount");

  function applyDateFilter() {
    const options = ["all", ...allDates.map((dg) => dg.date)];
    if (!options.includes(selectedDateFilter)) selectedDateFilter = "all";
    if (dateFilterSelect.dataset.options !== JSON.stringify(options)) {
      dateFilterSelect.dataset.options = JSON.stringify(options);
      dateFilterSelect.innerHTML = options.map((opt) =>
        \`<option value="\${esc(opt)}">\${opt === "all" ? "All dates" : esc(opt)}</option>\`
      ).join("");
      dateFilterSelect.value = selectedDateFilter;
    }

    const filtered = selectedDateFilter === "all" ? allDates : allDates.filter((dg) => dg.date === selectedDateFilter);
    const topicCount = filtered.reduce((n, dg) => n + dg.runs.reduce((m, r) => m + r.topics.length, 0), 0);
    dateFilterCount.textContent = \`\${topicCount} post\${topicCount === 1 ? "" : "s"}\`;
    renderRuns(filtered);
  }

  dateFilterSelect.addEventListener("change", () => {
    selectedDateFilter = dateFilterSelect.value;
    applyDateFilter();
  });

  // ── Polling ────────────────────────────────────────────────────────────────

  async function refresh() {
    try {
      const [statusResp, runsResp] = await Promise.all([
        fetch("/api/status"),
        fetch("/api/runs")
      ]);
      if (statusResp.ok) renderStatus(await statusResp.json());
      if (runsResp.ok) {
        allDates = await runsResp.json();
        applyDateFilter();
      }
    } catch { /* network blip — ignore */ }
  }

  runBtn.addEventListener("click", async () => {
    runBtn.disabled = true;
    const resp = await fetch("/api/run", { method: "POST" });
    if (!resp.ok && resp.status !== 409) showToast("Could not start engine. Check server logs.");
    await refresh();
  });

  refresh();
  setInterval(refresh, 2500);
</script>
</body>
</html>`;
}

// ── Editor HTML ───────────────────────────────────────────────────────────────

function renderEditorPage() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Edit carousel — Finance Content Engine</title>
  <style>
    :root {
      --bg: #0f1117; --surface: #1a1d27; --surface2: #22263a;
      --border: rgba(255,255,255,0.08); --border-accent: rgba(255,255,255,0.14);
      --ink: #e8eaf0; --muted: #8b8fa8; --subtle: #5a5e72;
      --green: #22c55e; --red: #ef4444; --gold: #f59e0b; --blue: #3b82f6;
      --radius: 10px; --radius-sm: 6px;
    }
    *, *::before, *::after { box-sizing: border-box; margin: 0; }
    body {
      background: var(--bg); color: var(--ink);
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, sans-serif;
      font-size: 13px; line-height: 1.5; -webkit-font-smoothing: antialiased;
      height: 100vh; overflow: hidden;
      display: grid; grid-template-rows: 56px 1fr;
    }
    header {
      display: flex; align-items: center; justify-content: space-between; gap: 16px;
      padding: 0 20px; border-bottom: 1px solid var(--border);
      background: rgba(15,17,23,0.9);
    }
    .hdr-left { display: flex; align-items: center; gap: 14px; min-width: 0; }
    .back-link {
      color: var(--muted); text-decoration: none; font-size: 13px; font-weight: 700;
      display: inline-flex; align-items: center; gap: 5px; flex-shrink: 0;
    }
    .back-link:hover { color: var(--ink); }
    .hdr-title { font-size: 14px; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 420px; }
    .hdr-right { display: flex; align-items: center; gap: 8px; }
    .btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      padding: 8px 16px; border: none; border-radius: var(--radius-sm);
      font-size: 13px; font-weight: 700; cursor: pointer; white-space: nowrap; text-decoration: none;
      transition: opacity 0.15s;
    }
    .btn:disabled { opacity: 0.4; cursor: not-allowed; }
    .btn-primary { background: var(--green); color: #fff; }
    .btn-primary:hover { opacity: 0.9; }
    .btn-ghost { background: var(--surface2); color: var(--ink); border: 1px solid var(--border-accent); }
    .btn-ghost:hover { background: rgba(255,255,255,0.08); }
    .btn-danger { background: rgba(239,68,68,0.14); color: var(--red); border: 1px solid rgba(239,68,68,0.3); }
    .save-status { font-size: 12px; color: var(--muted); min-width: 90px; }

    main { display: grid; grid-template-columns: 340px 1fr 300px; min-height: 0; }

    .rail { border-right: 1px solid var(--border); overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 16px; }
    .preview-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--subtle); }
    .preview-frame {
      background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
      overflow: hidden; aspect-ratio: 1080/1350; display: grid; place-items: center;
    }
    .preview-frame img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .thumbs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
    .thumb {
      position: relative; border: 2px solid var(--border); border-radius: var(--radius-sm);
      overflow: hidden; cursor: pointer; aspect-ratio: 1080/1350; background: var(--surface2);
    }
    .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .thumb.active { border-color: var(--green); }
    .thumb .n { position: absolute; bottom: 3px; right: 4px; font-size: 10px; font-weight: 800; color: #fff; text-shadow: 0 1px 3px rgba(0,0,0,0.9); }

    .canvas-wrap { overflow: auto; display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 20px 28px 28px; }
    .canvas {
      position: relative; width: 520px; height: 650px; flex-shrink: 0;
      background: #000; border-radius: 4px; overflow: hidden;
      box-shadow: 0 20px 60px rgba(0,0,0,0.5);
      background-size: cover; background-position: center;
    }
    /* Overlays are transparent hit-targets over the rendered PNG — the slide
       image itself shows the content. Text is drawn only while editing. */
    .el-box {
      position: absolute; border: 1px dashed transparent;
      cursor: move; user-select: none; overflow: hidden;
      display: flex; align-items: center; justify-content: flex-start;
      color: rgba(255,255,255,0.95); font-size: 11px; padding: 2px;
    }
    .el-box:hover { border-color: rgba(255,255,255,0.55); }
    .el-box.selected { border: 2px solid var(--green); z-index: 999 !important; }
    .el-box .txt { pointer-events: none; white-space: pre-wrap; overflow: hidden; width: 100%; line-height: 1.15; opacity: 0; }
    .el-box .txt[contenteditable="true"] {
      pointer-events: auto; cursor: text; outline: none; opacity: 1;
      background: rgba(10,12,18,0.82); border-radius: 3px;
    }
    /* While an element has pending unsaved geometry/text changes, show its text so it tracks the drag. */
    .el-box.dirty .txt { opacity: 1; text-shadow: 0 1px 4px rgba(0,0,0,0.8); }
    .handle {
      position: absolute; width: 10px; height: 10px; background: var(--green);
      border-radius: 2px; z-index: 1000;
    }
    .handle.nw { left: -5px; top: -5px; cursor: nwse-resize; }
    .handle.ne { right: -5px; top: -5px; cursor: nesw-resize; }
    .handle.sw { left: -5px; bottom: -5px; cursor: nesw-resize; }
    .handle.se { right: -5px; bottom: -5px; cursor: nwse-resize; }

    .props { border-left: 1px solid var(--border); overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 14px; }
    .props h3 { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--subtle); }
    .field { display: flex; flex-direction: column; gap: 5px; }
    .field label { font-size: 11px; color: var(--muted); font-weight: 600; }
    .field textarea, .field input {
      background: var(--surface2); border: 1px solid var(--border-accent); color: var(--ink);
      border-radius: var(--radius-sm); padding: 7px 9px; font-size: 13px; font-family: inherit;
    }
    .field textarea { resize: vertical; min-height: 60px; }
    .row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .empty-note { color: var(--subtle); font-size: 13px; padding: 20px 0; text-align: center; }
    .hidden-list { display: flex; flex-direction: column; gap: 6px; }
    .hidden-item {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      background: var(--surface2); border: 1px solid var(--border); border-radius: var(--radius-sm);
      padding: 6px 10px; font-size: 12px;
    }
    .hidden-item button { background: none; border: none; color: var(--green); font-weight: 700; cursor: pointer; font-size: 12px; }
    .layer-btns { display: flex; gap: 8px; }
    .layer-btns .btn { flex: 1; padding: 6px; font-size: 12px; }

    /* ── Insert toolbar ── */
    .toolbar {
      display: flex; align-items: center; gap: 6px;
      background: var(--surface); border: 1px solid var(--border);
      border-radius: 99px; padding: 6px 10px;
      box-shadow: 0 8px 24px rgba(0,0,0,0.35);
    }
    .toolbar .tlabel { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--subtle); padding: 0 6px; }
    .tool-btn {
      display: inline-flex; align-items: center; gap: 6px;
      background: var(--surface2); border: 1px solid var(--border-accent);
      color: var(--ink); border-radius: 99px; padding: 6px 13px;
      font-size: 12px; font-weight: 700; cursor: pointer;
      transition: background 0.15s, border-color 0.15s;
    }
    .tool-btn:hover { background: rgba(255,255,255,0.1); border-color: var(--green); }

    /* ── Style controls ── */
    .swatches { display: flex; flex-wrap: wrap; gap: 6px; }
    .swatch {
      width: 24px; height: 24px; border-radius: 6px; cursor: pointer;
      border: 1px solid var(--border-accent); padding: 0;
      transition: transform 0.1s;
    }
    .swatch:hover { transform: scale(1.15); }
    .swatch.none {
      background: repeating-conic-gradient(#3a3f55 0% 25%, #22263a 0% 50%) 0 0 / 12px 12px;
      position: relative;
    }
    .swatch.none::after { content: "✕"; position: absolute; inset: 0; display: grid; place-items: center; font-size: 11px; color: var(--red); }
    .color-row { display: flex; align-items: center; gap: 8px; }
    .color-row input[type="color"] {
      width: 34px; height: 28px; padding: 2px; cursor: pointer;
      background: var(--surface2); border: 1px solid var(--border-accent); border-radius: var(--radius-sm);
    }
    .seg { display: flex; border: 1px solid var(--border-accent); border-radius: var(--radius-sm); overflow: hidden; }
    .seg button {
      flex: 1; background: var(--surface2); border: none; color: var(--muted);
      padding: 6px 0; font-size: 12px; font-weight: 700; cursor: pointer;
    }
    .seg button + button { border-left: 1px solid var(--border-accent); }
    .seg button.on { background: var(--green); color: #fff; }
    .field select {
      background: var(--surface2); border: 1px solid var(--border-accent); color: var(--ink);
      border-radius: var(--radius-sm); padding: 7px 9px; font-size: 13px; font-family: inherit;
    }
    .field input[type="range"] { accent-color: var(--green); }
    .range-val { font-size: 11px; color: var(--subtle); min-width: 32px; text-align: right; }
    .range-row { display: flex; align-items: center; gap: 8px; }
    .range-row input { flex: 1; }
    .props-section { border-top: 1px solid var(--border); padding-top: 12px; display: flex; flex-direction: column; gap: 10px; }
    .toast {
      position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%) translateY(8px);
      background: #fff; color: #111; padding: 10px 20px; border-radius: 99px;
      font-size: 13px; font-weight: 700; box-shadow: 0 8px 32px rgba(0,0,0,0.3);
      opacity: 0; transition: opacity 0.2s, transform 0.2s; pointer-events: none; z-index: 10000;
    }
    .toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }
  </style>
</head>
<body>
  <header>
    <div class="hdr-left">
      <a class="back-link" href="/">&larr; Dashboard</a>
      <span class="hdr-title" id="hdrTitle">Loading…</span>
    </div>
    <div class="hdr-right">
      <span class="save-status" id="saveStatus"></span>
      <a class="btn btn-ghost" id="downloadBtn" href="#" download>Download ZIP</a>
      <button class="btn btn-primary" id="saveBtn" type="button" disabled>Save slide</button>
    </div>
  </header>
  <main>
    <div class="rail">
      <div>
        <div class="preview-title" style="margin-bottom:8px">Current image</div>
        <div class="preview-frame"><img id="previewImg" alt="Slide preview" /></div>
      </div>
      <div>
        <div class="preview-title" style="margin-bottom:8px">All slides</div>
        <div class="thumbs" id="thumbs"></div>
      </div>
    </div>

    <div class="canvas-wrap">
      <div class="toolbar">
        <span class="tlabel">Insert</span>
        <button class="tool-btn" data-add="text" type="button">T Text</button>
        <button class="tool-btn" data-add="box" type="button">▭ Box</button>
        <button class="tool-btn" data-add="pill" type="button">⬭ Badge</button>
        <button class="tool-btn" data-add="circle" type="button">◯ Circle</button>
        <button class="tool-btn" data-add="line" type="button">— Line</button>
      </div>
      <div class="canvas" id="canvas"></div>
    </div>

    <div class="props" id="props">
      <div class="empty-note">Select an element on the canvas to edit it.</div>
    </div>
  </main>

  <div class="toast" id="toast"></div>

<script>
  const $ = (sel, root) => (root || document).querySelector(sel);
  const CANVAS_W = 1080, CANVAS_H = 1350;

  const pathParts = decodeURIComponent(location.pathname).split("/").filter(Boolean);
  // /editor/:date/:folder  or  /editor/:date/:runId/:folder
  const [, date, p2, p3] = pathParts;
  const runId  = p3 ? p2 : undefined;
  const folder = p3 ? p3 : p2;
  const apiBase = "/api/editor/" + [date, runId, folder].filter(Boolean).map(encodeURIComponent).join("/");

  let data = null;              // { title, content, editorState, slideUrls, downloadUrl }
  let slideIndex = 0;
  let selectedId = null;
  let dirty = false;
  const dirtyEls = new Set();   // element ids changed since last save — their text is drawn live

  let toastTimer;
  function showToast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2200);
  }

  function currentSlideState() {
    let slide = data.editorState.slides.find((s) => s.index === slideIndex);
    if (!slide) {
      slide = { index: slideIndex, elements: [] };
      data.editorState.slides.push(slide);
    }
    return slide;
  }

  function currentElements() {
    return currentSlideState().elements;
  }

  // ── Palette (from this carousel's design system) ─────────────────────────

  function toHex(v) {
    if (!v) return "#ffffff";
    if (v.startsWith("#")) return v.length === 4 ? "#" + [...v.slice(1)].map((c) => c + c).join("") : v.slice(0, 7);
    const m = v.match(/rgba?\\(\\s*(\\d+)[,\\s]+(\\d+)[,\\s]+(\\d+)/);
    if (!m) return "#ffffff";
    return "#" + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("");
  }

  function brandPalette() {
    const colors = (data.content.visual && data.content.visual.theme && data.content.visual.theme.colors) || {};
    const picks = ["accent", "accentMuted", "ink", "bg", "surface", "positive", "negative", "warning"]
      .map((k) => colors[k]).filter((v) => typeof v === "string" && v.startsWith("#"));
    return [...new Set([...picks, "#ffffff", "#0b0f14", "#f59e0b", "#ef4444", "#22c55e"])].slice(0, 10);
  }

  // ── Insert new elements ──────────────────────────────────────────────────

  const ELEMENT_PRESETS = {
    text:   { kind: "text",  label: "Text",   editableText: true,  w: 620, h: 90,  text: "Add your text", fontSize: 44, fontWeight: 800, textAlign: "left" },
    box:    { kind: "shape", label: "Box",    editableText: false, w: 340, h: 220, borderRadius: 14, bgIndex: 0, opacity: 1 },
    pill:   { kind: "text",  label: "Badge",  editableText: true,  w: 320, h: 72,  text: "LABEL", fontSize: 26, fontWeight: 800, textAlign: "center", borderRadius: 999, bgIndex: 1, colorOverride: "#ffffff" },
    circle: { kind: "shape", label: "Circle", editableText: false, w: 220, h: 220, borderRadius: 999, bgIndex: 2, opacity: 1 },
    line:   { kind: "shape", label: "Line",   editableText: false, w: 460, h: 8,   borderRadius: 4, bgIndex: 0, opacity: 1 }
  };

  function addElement(presetKey) {
    const p = ELEMENT_PRESETS[presetKey];
    const elements = currentElements();
    const pal = brandPalette();
    const el = {
      id: "custom-" + Date.now().toString(36) + Math.floor(Math.random() * 1000),
      kind: p.kind, label: p.label,
      editableText: p.editableText, deletable: true,
      x: Math.round((CANVAS_W - p.w) / 2), y: Math.round((CANVAS_H - p.h) / 2),
      width: p.w, height: p.h, rotation: 0,
      zIndex: Math.max(0, ...elements.map((e) => e.zIndex || 0)) + 1,
      deleted: false
    };
    if (p.text !== undefined)         el.text = p.text;
    if (p.fontSize)                   el.fontSize = p.fontSize;
    if (p.fontWeight)                 el.fontWeight = p.fontWeight;
    if (p.textAlign)                  el.textAlign = p.textAlign;
    if (p.borderRadius !== undefined) el.borderRadius = p.borderRadius;
    if (p.opacity !== undefined)      el.opacity = p.opacity;
    if (p.bgIndex !== undefined)      el.background = pal[p.bgIndex] || "#22c55e";
    if (p.colorOverride)              el.color = p.colorOverride;
    else if (p.kind === "text")       el.color = "#ffffff";

    elements.push(el);
    dirtyEls.add(el.id);
    setDirty(true);
    selectElement(el.id);
  }

  [...document.querySelectorAll("[data-add]")].forEach((btn) => {
    btn.addEventListener("click", () => addElement(btn.dataset.add));
  });

  function duplicateElement(src) {
    const elements = currentElements();
    const copy = JSON.parse(JSON.stringify(src));
    copy.id = "custom-" + Date.now().toString(36) + Math.floor(Math.random() * 1000);
    copy.label = src.label + " copy";
    copy.deletable = true;
    copy.editableText = src.editableText;
    copy.x = Math.min(src.x + 28, CANVAS_W - 40);
    copy.y = Math.min(src.y + 28, CANVAS_H - 40);
    copy.zIndex = Math.max(0, ...elements.map((e) => e.zIndex || 0)) + 1;
    copy.deleted = false;
    elements.push(copy);
    dirtyEls.add(copy.id);
    setDirty(true);
    selectElement(copy.id);
  }

  function setDirty(v) {
    dirty = v;
    $("#saveBtn").disabled = !v;
    $("#saveStatus").textContent = v ? "Unsaved changes" : "";
  }

  async function load() {
    const resp = await fetch(apiBase);
    if (!resp.ok) {
      document.body.innerHTML = '<div style="padding:40px;color:#8b8fa8">Could not load this topic for editing — it may need to be regenerated. <a href="/" style="color:#22c55e">Back to dashboard</a></div>';
      return;
    }
    data = await resp.json();
    $("#hdrTitle").textContent = data.title;
    $("#downloadBtn").href = data.downloadUrl;
    renderThumbs();
    selectSlide(0);
  }

  function renderThumbs() {
    $("#thumbs").innerHTML = data.slideUrls.map((url, i) => \`
      <div class="thumb \${i === slideIndex ? "active" : ""}" data-i="\${i}">
        <img src="\${url}" loading="lazy" />
        <span class="n">\${i + 1}</span>
      </div>
    \`).join("");
    [...$("#thumbs").querySelectorAll(".thumb")].forEach((el) => {
      el.addEventListener("click", () => selectSlide(Number(el.dataset.i)));
    });
  }

  function selectSlide(i) {
    if (dirty && i !== slideIndex && !confirm("Discard unsaved changes on this slide?")) return;
    slideIndex = i;
    selectedId = null;
    dirtyEls.clear();
    setDirty(false);
    renderThumbs();
    $("#previewImg").src = data.slideUrls[slideIndex];
    renderCanvas();
    renderProps();
  }

  // ── Canvas rendering ─────────────────────────────────────────────────────

  function scale() { return $("#canvas").clientWidth / CANVAS_W; }

  function renderCanvas() {
    const canvas = $("#canvas");
    canvas.style.backgroundImage = 'url("' + data.slideUrls[slideIndex] + '")';
    canvas.innerHTML = "";
    const s = scale();
    for (const el of currentElements()) {
      if (el.deleted) continue;
      const box = document.createElement("div");
      box.className = "el-box " + (el.kind === "text" ? "text-box" : "shape-box")
        + (el.id === selectedId ? " selected" : "")
        + (dirtyEls.has(el.id) ? " dirty" : "");
      box.dataset.id = el.id;
      box.style.left = (el.x * s) + "px";
      box.style.top = (el.y * s) + "px";
      box.style.width = (el.width * s) + "px";
      box.style.height = (el.height * s) + "px";
      box.style.zIndex = String(el.zIndex ?? 1);
      box.style.transform = el.rotation ? "rotate(" + el.rotation + "deg)" : "";
      box.style.fontSize = Math.max(8, (el.fontSize || 16) * s) + "px";
      box.style.color = el.color || "inherit";
      if (el.fontWeight) box.style.fontWeight = String(el.fontWeight);
      if (el.textAlign) {
        box.style.textAlign = el.textAlign;
        box.style.justifyContent = el.textAlign === "center" ? "center" : el.textAlign === "right" ? "flex-end" : "flex-start";
      }
      if (el.lineHeight) box.style.lineHeight = String(el.lineHeight);
      if (el.letterSpacing !== undefined) box.style.letterSpacing = (el.letterSpacing * s) + "px";
      // Unsaved elements draw their fill live so the preview matches the next render
      if (dirtyEls.has(el.id)) {
        if (el.background && el.background !== "rgba(0, 0, 0, 0)") box.style.background = el.background;
        if (el.borderRadius !== undefined) box.style.borderRadius = Math.max(0, el.borderRadius * s) + "px";
        if (el.opacity !== undefined) box.style.opacity = String(el.opacity);
      }

      const txt = document.createElement("div");
      txt.className = "txt";
      txt.textContent = el.text || "";
      if (el.textAlign) txt.style.textAlign = el.textAlign;
      box.appendChild(txt);

      if (el.id === selectedId) {
        for (const corner of ["nw", "ne", "sw", "se"]) {
          const h = document.createElement("div");
          h.className = "handle " + corner;
          h.dataset.corner = corner;
          box.appendChild(h);
        }
      }

      box.addEventListener("mousedown", (e) => onBoxMouseDown(e, el));
      box.addEventListener("dblclick", (e) => {
        if (!el.editableText) return;
        e.stopPropagation();
        txt.contentEditable = "true";
        txt.focus();
        document.execCommand("selectAll", false, null);
      });
      txt.addEventListener("blur", () => {
        if (txt.contentEditable !== "true") return;
        txt.contentEditable = "false";
        el.text = txt.textContent;
        dirtyEls.add(el.id);
        setDirty(true);
      });
      txt.addEventListener("mousedown", (e) => { if (txt.contentEditable === "true") e.stopPropagation(); });

      canvas.appendChild(box);
    }
    canvas.addEventListener("mousedown", (e) => { if (e.target === canvas) selectElement(null); }, { once: true });
  }

  function selectElement(id) {
    selectedId = id;
    renderCanvas();
    renderProps();
  }

  function onBoxMouseDown(e, el) {
    e.preventDefault();
    e.stopPropagation();
    if (selectedId !== el.id) selectElement(el.id);

    const corner = e.target.dataset && e.target.dataset.corner;
    const s = scale();
    const startX = e.clientX, startY = e.clientY;
    const orig = { x: el.x, y: el.y, width: el.width, height: el.height };

    function onMove(ev) {
      const dx = (ev.clientX - startX) / s;
      const dy = (ev.clientY - startY) / s;
      if (!corner) {
        el.x = orig.x + dx;
        el.y = orig.y + dy;
      } else {
        if (corner.includes("e")) el.width  = Math.max(12, orig.width + dx);
        if (corner.includes("s")) el.height = Math.max(12, orig.height + dy);
        if (corner.includes("w")) { el.width  = Math.max(12, orig.width - dx);  el.x = orig.x + dx; }
        if (corner.includes("n")) { el.height = Math.max(12, orig.height - dy); el.y = orig.y + dy; }
      }
      dirtyEls.add(el.id);
      renderCanvas();
      renderProps();
      setDirty(true);
    }
    function onUp() {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    }
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }

  // ── Properties panel ─────────────────────────────────────────────────────

  function renderProps() {
    const props = $("#props");
    const elements = currentElements();
    const el = elements.find((e) => e.id === selectedId && !e.deleted);
    const hidden = elements.filter((e) => e.deleted);

    if (!elements.length) {
      props.innerHTML = '<div class="empty-note">No editable elements captured for this slide yet — regenerate the topic to enable freeform editing.</div>';
      return;
    }

    if (!el) {
      props.innerHTML = '<div class="empty-note">Select an element on the canvas to edit it.</div>' + hiddenListHtml(hidden);
      bindHiddenList();
      return;
    }

    const pal = brandPalette();
    const isText = el.kind === "text" || el.editableText;
    const swatches = (prop) =>
      '<div class="swatches">' +
      (prop === "background" ? '<button class="swatch none" data-swatch="background:" title="No fill"></button>' : "") +
      pal.map((c) => \`<button class="swatch" data-swatch="\${prop}:\${c}" style="background:\${c}" title="\${c}"></button>\`).join("") +
      "</div>";

    props.innerHTML = \`
      <h3>\${esc(el.label)}</h3>
      \${el.editableText ? \`
        <div class="field">
          <label>Text</label>
          <textarea id="propText">\${esc(el.text || "")}</textarea>
        </div>
      \` : ""}

      <div class="row2">
        <div class="field"><label>X</label><input type="number" id="propX" value="\${Math.round(el.x)}" /></div>
        <div class="field"><label>Y</label><input type="number" id="propY" value="\${Math.round(el.y)}" /></div>
      </div>
      <div class="row2">
        <div class="field"><label>Width</label><input type="number" id="propW" value="\${Math.round(el.width)}" /></div>
        <div class="field"><label>Height</label><input type="number" id="propH" value="\${Math.round(el.height)}" /></div>
      </div>

      \${isText ? \`
      <div class="props-section">
        <h3>Typography</h3>
        <div class="row2">
          <div class="field"><label>Font size</label><input type="number" id="propFont" value="\${el.fontSize || 16}" /></div>
          <div class="field"><label>Weight</label>
            <select id="propWeight">
              \${[400, 500, 600, 700, 800, 900].map((w) => \`<option value="\${w}" \${(el.fontWeight || 700) === w ? "selected" : ""}>\${w}</option>\`).join("")}
            </select>
          </div>
        </div>
        <div class="field"><label>Align</label>
          <div class="seg" id="propAlign">
            \${["left", "center", "right"].map((a) => \`<button type="button" data-align="\${a}" class="\${(el.textAlign || "left") === a ? "on" : ""}">\${a === "left" ? "⇤" : a === "center" ? "⇔" : "⇥"}</button>\`).join("")}
          </div>
        </div>
        <div class="row2">
          <div class="field"><label>Line height</label><input type="number" id="propLineH" step="0.05" value="\${el.lineHeight || 1.15}" /></div>
          <div class="field"><label>Letter spacing</label><input type="number" id="propLetter" step="0.5" value="\${el.letterSpacing ?? 0}" /></div>
        </div>
        <div class="field"><label>Text color</label>
          <div class="color-row"><input type="color" id="propColor" value="\${toHex(el.color)}" /><span class="range-val">\${esc(toHex(el.color))}</span></div>
          \${swatches("color")}
        </div>
      </div>
      \` : ""}

      <div class="props-section">
        <h3>Fill &amp; effects</h3>
        <div class="field"><label>Fill color</label>
          <div class="color-row"><input type="color" id="propBg" value="\${toHex(el.background)}" /><span class="range-val">\${el.background && el.background !== "rgba(0, 0, 0, 0)" ? esc(toHex(el.background)) : "none"}</span></div>
          \${swatches("background")}
        </div>
        <div class="row2">
          <div class="field"><label>Corner radius</label><input type="number" id="propRadius" value="\${el.borderRadius ?? 0}" /></div>
          <div class="field"><label>Rotation (deg)</label><input type="number" id="propRot" value="\${el.rotation || 0}" /></div>
        </div>
        <div class="field"><label>Opacity</label>
          <div class="range-row">
            <input type="range" id="propOpacity" min="0" max="1" step="0.05" value="\${el.opacity ?? 1}" />
            <span class="range-val" id="opacityVal">\${Math.round((el.opacity ?? 1) * 100)}%</span>
          </div>
        </div>
      </div>

      <div class="props-section">
        <h3>Arrange</h3>
        <div class="layer-btns">
          <button class="btn btn-ghost" id="bringFront" type="button">To front</button>
          <button class="btn btn-ghost" id="sendBack" type="button">To back</button>
        </div>
        <div class="layer-btns">
          <button class="btn btn-ghost" id="duplicateEl" type="button">Duplicate</button>
          \${el.deletable ? '<button class="btn btn-danger" id="deleteEl" type="button">Delete</button>' : ""}
        </div>
      </div>
      \${hiddenListHtml(hidden)}
    \`;

    const touch = () => { dirtyEls.add(el.id); setDirty(true); renderCanvas(); };

    const bind = (id, prop, parse) => {
      const input = $("#" + id);
      if (!input) return;
      input.addEventListener("input", () => {
        el[prop] = parse ? parse(input.value) : input.value;
        touch();
      });
    };
    bind("propText", "text");
    bind("propX", "x", Number);
    bind("propY", "y", Number);
    bind("propW", "width", Number);
    bind("propH", "height", Number);
    bind("propFont", "fontSize", Number);
    bind("propWeight", "fontWeight", Number);
    bind("propLineH", "lineHeight", Number);
    bind("propLetter", "letterSpacing", Number);
    bind("propRot", "rotation", Number);
    bind("propRadius", "borderRadius", Number);
    bind("propColor", "color");

    $("#propBg")?.addEventListener("input", (e) => { el.background = e.target.value; touch(); });

    $("#propOpacity")?.addEventListener("input", (e) => {
      el.opacity = Number(e.target.value);
      $("#opacityVal").textContent = Math.round(el.opacity * 100) + "%";
      touch();
    });

    [...props.querySelectorAll("[data-swatch]")].forEach((btn) => {
      btn.addEventListener("click", () => {
        const [prop, value] = btn.dataset.swatch.split(":");
        if (prop === "background" && !value) el.background = "rgba(0, 0, 0, 0)";
        else el[prop] = value;
        touch();
        renderProps();
      });
    });

    [...props.querySelectorAll("[data-align]")].forEach((btn) => {
      btn.addEventListener("click", () => {
        el.textAlign = btn.dataset.align;
        touch();
        renderProps();
      });
    });

    $("#bringFront")?.addEventListener("click", () => {
      el.zIndex = Math.max(0, ...elements.map((e) => e.zIndex || 0)) + 1;
      touch();
    });
    $("#sendBack")?.addEventListener("click", () => {
      el.zIndex = Math.min(0, ...elements.map((e) => e.zIndex || 0)) - 1;
      touch();
    });
    $("#duplicateEl")?.addEventListener("click", () => duplicateElement(el));
    $("#deleteEl")?.addEventListener("click", () => {
      el.deleted = true;
      selectedId = null;
      dirtyEls.add(el.id);
      setDirty(true);
      renderCanvas();
      renderProps();
    });

    bindHiddenList();
  }

  function hiddenListHtml(hidden) {
    if (!hidden.length) return "";
    return '<div><h3 style="margin-bottom:8px">Hidden elements</h3><div class="hidden-list">' +
      hidden.map((e) => \`<div class="hidden-item"><span>\${esc(e.label)}</span><button data-restore="\${esc(e.id)}">Restore</button></div>\`).join("") +
      "</div></div>";
  }

  function bindHiddenList() {
    [...document.querySelectorAll("[data-restore]")].forEach((btn) => {
      btn.addEventListener("click", () => {
        const el = currentElements().find((e) => e.id === btn.dataset.restore);
        if (el) el.deleted = false;
        setDirty(true);
        renderCanvas();
        renderProps();
      });
    });
  }

  function esc(v) {
    return String(v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
  }

  // ── Save ─────────────────────────────────────────────────────────────────

  $("#saveBtn").addEventListener("click", async () => {
    const btn = $("#saveBtn");
    btn.disabled = true;
    $("#saveStatus").textContent = "Saving…";
    try {
      const resp = await fetch(apiBase + "/slide/" + slideIndex, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ elements: currentElements() })
      });
      const result = await resp.json();
      if (!resp.ok) throw new Error(result.error || "Save failed");

      const slideState = data.editorState.slides.find((s) => s.index === slideIndex);
      if (slideState) slideState.elements = result.elements;
      data.slideUrls[slideIndex] = result.slideUrl;
      data.content.slides[slideIndex] = result.slideContent;

      $("#previewImg").src = result.slideUrl;
      dirtyEls.clear();
      renderThumbs();
      renderCanvas();
      setDirty(false);
      showToast("Slide saved");
    } catch (err) {
      showToast(err.message || "Save failed");
      btn.disabled = false;
    }
  });

  window.addEventListener("beforeunload", (e) => {
    if (dirty) { e.preventDefault(); e.returnValue = ""; }
  });

  // ── Keyboard shortcuts: arrows nudge, Delete removes, Cmd/Ctrl+D duplicates ──
  document.addEventListener("keydown", (e) => {
    const tag = (document.activeElement && document.activeElement.tagName) || "";
    if (tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT" || document.activeElement?.isContentEditable) return;
    const el = currentElements().find((x) => x.id === selectedId && !x.deleted);
    if (!el) return;

    if (e.key === "Escape") { selectElement(null); return; }
    if ((e.key === "Delete" || e.key === "Backspace") && el.deletable) {
      e.preventDefault();
      el.deleted = true;
      selectedId = null;
      dirtyEls.add(el.id);
      setDirty(true);
      renderCanvas(); renderProps();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d") {
      e.preventDefault();
      duplicateElement(el);
      return;
    }
    const step = e.shiftKey ? 10 : 2;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[e.key]) {
      e.preventDefault();
      el.x += moves[e.key][0];
      el.y += moves[e.key][1];
      dirtyEls.add(el.id);
      setDirty(true);
      renderCanvas(); renderProps();
    }
  });

  load();
</script>
</body>
</html>`;
}

// ── Express app ───────────────────────────────────────────────────────────────

function triggerRun(): boolean {
  if (runState.running) return false;

  runState.running    = true;
  runState.startedAt  = new Date().toISOString();
  runState.finishedAt = undefined;
  runState.error      = undefined;
  runState.events     = [];

  runEngine((event) => {
    runState.events.push(event);
    runState.events = runState.events.slice(-100);
  })
    .then((result) => { runState.lastResult = result; })
    .catch((error) => {
      const msg = error instanceof Error ? error.message : String(error);
      runState.error = msg;
      runState.events.push({ time: new Date().toISOString(), stage: "failed", message: msg });
      logger.error("Dashboard run failed", { error: msg });
    })
    .finally(() => {
      runState.running    = false;
      runState.finishedAt = new Date().toISOString();
    });

  return true;
}

export interface DashboardOptions {
  scheduleEnabled?: boolean;
}

export function startDashboard(options: DashboardOptions = {}) {
  const app = express();
  app.use(express.json());
  app.use("/output", express.static(config.OUTPUT_DIR));

  app.get("/", (_req, res) => { res.send(renderDashboard()); });

  app.get("/api/status", (_req, res) => { res.json(runState); });

  app.get("/api/runs", async (_req, res) => { res.json(await listRuns()); });

  app.post("/api/run", (_req, res) => {
    if (!triggerRun()) {
      res.status(409).json({ ok: false, message: "Engine is already running." });
      return;
    }
    res.status(202).json({ ok: true });
  });

  const scheduleOutput = async (req: express.Request, res: express.Response) => {
    const { target } = resolveEditorTarget(req);
    if (!target) { res.status(400).json({ ok: false, error: "Invalid output path." }); return; }

    const scheduleLocalIndia = req.body?.scheduleLocalIndia;
    if (typeof scheduleLocalIndia !== "string") {
      res.status(400).json({ ok: false, error: "Choose a valid schedule date and time." });
      return;
    }
    if (schedulingPosts.has(target)) {
      res.status(409).json({ ok: false, error: "This post is already being scheduled." });
      return;
    }

    try {
      const existing = await readScheduleStatus(target);
      if (existing?.status === "scheduled") {
        res.status(409).json({ ok: false, error: "This post is already scheduled." });
        return;
      }
      schedulingPosts.add(target);
      const schedule = await scheduleCarouselPost({ outputDir: target, scheduleLocalIndia });
      res.json({ ok: true, schedule });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Scheduling failed.";
      logger.error("Carousel scheduling failed", { outputDir: target, error: message });
      res.status(500).json({ ok: false, error: message });
    } finally {
      schedulingPosts.delete(target);
    }
  };

  app.post("/api/schedule/:date/:folder", scheduleOutput);
  app.post("/api/schedule/:date/:runId/:folder", scheduleOutput);

  const rescheduleOutput = async (req: express.Request, res: express.Response) => {
    const { target } = resolveEditorTarget(req);
    if (!target) { res.status(400).json({ ok: false, error: "Invalid output path." }); return; }

    const scheduleLocalIndia = req.body?.scheduleLocalIndia;
    if (typeof scheduleLocalIndia !== "string") {
      res.status(400).json({ ok: false, error: "Choose a valid schedule date and time." });
      return;
    }
    if (schedulingPosts.has(target)) {
      res.status(409).json({ ok: false, error: "This post is already being scheduled." });
      return;
    }

    try {
      schedulingPosts.add(target);
      const schedule = await reschedulePost({ outputDir: target, scheduleLocalIndia });
      res.json({ ok: true, schedule });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Reschedule failed.";
      logger.error("Carousel reschedule failed", { outputDir: target, error: message });
      res.status(500).json({ ok: false, error: message });
    } finally {
      schedulingPosts.delete(target);
    }
  };

  app.post("/api/reschedule/:date/:folder", rescheduleOutput);
  app.post("/api/reschedule/:date/:runId/:folder", rescheduleOutput);

  const deleteOutput = async (req: express.Request, res: express.Response) => {
    const { target } = resolveEditorTarget(req);
    if (!target) { res.status(400).json({ ok: false, error: "Invalid output path." }); return; }
    if (schedulingPosts.has(target)) {
      res.status(409).json({ ok: false, error: "This post is currently being scheduled — try again in a moment." });
      return;
    }
    if (deletingPosts.has(target)) {
      res.status(409).json({ ok: false, error: "This post is already being deleted." });
      return;
    }

    try {
      deletingPosts.add(target);
      // DB row goes first: if this fails we abort before touching the (much harder
      // to recover) on-disk images, leaving the post fully intact either way.
      await deleteContentPost(target);
      await rm(target, { recursive: true, force: true });
      res.json({ ok: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Delete failed.";
      logger.error("Post delete failed", { outputDir: target, error: message });
      res.status(500).json({ ok: false, error: message });
    } finally {
      deletingPosts.delete(target);
    }
  };

  app.delete("/api/posts/:date/:folder", deleteOutput);
  app.delete("/api/posts/:date/:runId/:folder", deleteOutput);

  const saveCaption = async (req: express.Request, res: express.Response) => {
    const { target, outputParts } = resolveEditorTarget(req);
    if (!target) { res.status(400).json({ ok: false, error: "Invalid output path." }); return; }

    const caption = typeof req.body?.caption === "string" ? req.body.caption.trim() : "";
    if (!caption) { res.status(400).json({ ok: false, error: "Caption cannot be empty." }); return; }
    if (caption.length > 2200) {
      res.status(400).json({ ok: false, error: "Instagram captions cannot exceed 2,200 characters." });
      return;
    }

    try {
      const existing = await readScheduleStatus(target);
      if (existing?.status === "scheduled") {
        res.status(409).json({ ok: false, error: "This post is already scheduled in Buffer, so its caption can no longer be changed here." });
        return;
      }

      const contentPath = path.join(target, "content.json");
      const content = JSON.parse(await readFile(contentPath, "utf8")) as CarouselContent;
      // Manual edits are freeform, so store the exact textarea value as the publishable caption.
      content.caption = caption;
      content.cta = "";
      content.hashtags = [];
      const savedCaption = `${caption}\n`;
      await Promise.all([
        writeJson(contentPath, content),
        writeFile(path.join(target, "caption.txt"), savedCaption, "utf8")
      ]);
      await updatePostCaption(target, savedCaption.trimEnd());

      res.json({
        ok: true,
        caption,
        captionUrl: `/output/${outputParts.map(encodeURIComponent).join("/")}/caption.txt`
      });
    } catch (error) {
      logger.error("Caption save failed", { outputDir: target, error: String(error) });
      res.status(500).json({ ok: false, error: error instanceof Error ? error.message : "Caption save failed." });
    }
  };

  const regeneratePostCaption = async (req: express.Request, res: express.Response) => {
    const { target, outputParts } = resolveEditorTarget(req);
    if (!target) { res.status(400).json({ ok: false, error: "Invalid output path." }); return; }
    if (regeneratingCaptions.has(target)) {
      res.status(409).json({ ok: false, error: "This caption is already being regenerated." });
      return;
    }

    try {
      const existing = await readScheduleStatus(target);
      if (existing?.status === "scheduled") {
        res.status(409).json({ ok: false, error: "This post is already scheduled in Buffer, so its caption can no longer be changed here." });
        return;
      }

      regeneratingCaptions.add(target);
      const contentPath = path.join(target, "content.json");
      const content = JSON.parse(await readFile(contentPath, "utf8")) as CarouselContent;
      const generated = await regenerateCaption(content);
      const updatedContent: CarouselContent = { ...content, ...generated };
      const caption = formatCaption(updatedContent).trimEnd();
      if (caption.length > 2200) {
        throw new Error("The generated caption exceeded Instagram's 2,200-character limit. Try regenerating it again.");
      }

      await Promise.all([
        writeJson(contentPath, updatedContent),
        writeFile(path.join(target, "caption.txt"), `${caption}\n`, "utf8")
      ]);
      await updatePostCaption(target, caption);

      res.json({
        ok: true,
        caption,
        captionUrl: `/output/${outputParts.map(encodeURIComponent).join("/")}/caption.txt`
      });
    } catch (error) {
      logger.error("Caption regeneration failed", { outputDir: target, error: String(error) });
      res.status(500).json({ ok: false, error: error instanceof Error ? error.message : "Caption regeneration failed." });
    } finally {
      regeneratingCaptions.delete(target);
    }
  };

  app.post("/api/caption/:date/:folder/regenerate", regeneratePostCaption);
  app.post("/api/caption/:date/:runId/:folder/regenerate", regeneratePostCaption);
  app.post("/api/caption/:date/:folder", saveCaption);
  app.post("/api/caption/:date/:runId/:folder", saveCaption);

  const downloadOutput = async (req: express.Request, res: express.Response) => {
    const date   = String(req.params.date ?? "");
    const runId  = req.params.runId ? String(req.params.runId) : undefined;
    const folder = String(req.params.folder ?? "");
    const target = safeOutputDir(date, runId ?? folder, runId ? folder : undefined);

    if (!target) { res.status(400).send("Invalid output path."); return; }

    try { await stat(target); } catch {
      res.status(404).send("Generated output not found."); return;
    }

    res.attachment(`${req.params.folder}.zip`);
    const archive = new ZipArchive({ zlib: { level: 9 } });
    archive.on("error", (err: ArchiverError) => {
      logger.error("ZIP creation failed", { error: String(err) });
      res.destroy(err);
    });
    archive.pipe(res);
    for (const file of await readdir(target)) {
      archive.append(createReadStream(path.join(target, file)), { name: file });
    }
    await archive.finalize();
  };

  app.get("/download/:date/:folder",         downloadOutput);
  app.get("/download/:date/:runId/:folder",  downloadOutput);

  const getEditorData = async (req: express.Request, res: express.Response) => {
    const { target, outputParts } = resolveEditorTarget(req);
    if (!target) { res.status(400).json({ error: "Invalid output path." }); return; }

    try {
      const content = JSON.parse(await readFile(path.join(target, "content.json"), "utf8")) as CarouselContent;
      const stateRaw = await readFile(path.join(target, "editor-state.json"), "utf8").catch(() => null);
      const editorState: EditorState = stateRaw ? JSON.parse(stateRaw) : { slides: [] };
      const slideUrls = await Promise.all(
        content.slides.map((_, i) =>
          cacheBustedUrl(
            path.join(target, `slide-${i + 1}.png`),
            `/output/${outputParts.map(encodeURIComponent).join("/")}/slide-${i + 1}.png`
          )
        )
      );
      res.json({
        title: content.title,
        content,
        editorState,
        slideUrls,
        downloadUrl: `/download/${outputParts.map(encodeURIComponent).join("/")}`
      });
    } catch {
      res.status(404).json({ error: "Generated output not found, or missing editor data — regenerate this topic to enable editing." });
    }
  };

  const saveEditorSlide = async (req: express.Request, res: express.Response) => {
    const { target, outputParts } = resolveEditorTarget(req);
    if (!target) { res.status(400).json({ error: "Invalid output path." }); return; }

    const slideIndex = Number.parseInt(String(req.params.index ?? ""), 10);
    const elements = req.body?.elements as ElementBox[] | undefined;
    if (!Number.isInteger(slideIndex) || slideIndex < 0 || !Array.isArray(elements)) {
      res.status(400).json({ error: "Invalid request body." });
      return;
    }

    try {
      const contentPath = path.join(target, "content.json");
      const content = JSON.parse(await readFile(contentPath, "utf8")) as CarouselContent;
      if (!content.slides[slideIndex]) { res.status(404).json({ error: "Slide not found." }); return; }

      applyElementTextToContent(content, slideIndex, elements);
      const { elements: savedElements } = await rerenderSlide(target, content, slideIndex, elements);
      await Promise.all([
        writeJson(contentPath, content),
        updateEditorStateSlide(target, slideIndex, savedElements)
      ]);

      const slideUrl = await cacheBustedUrl(
        path.join(target, `slide-${slideIndex + 1}.png`),
        `/output/${outputParts.map(encodeURIComponent).join("/")}/slide-${slideIndex + 1}.png`
      );

      res.json({ ok: true, slideUrl, elements: savedElements, slideContent: content.slides[slideIndex] });
    } catch (error) {
      logger.error("Slide re-render failed", { error: String(error) });
      res.status(500).json({ error: error instanceof Error ? error.message : "Re-render failed." });
    }
  };

  app.get("/api/editor/:date/:folder",                       getEditorData);
  app.get("/api/editor/:date/:runId/:folder",                getEditorData);
  app.post("/api/editor/:date/:folder/slide/:index",         saveEditorSlide);
  app.post("/api/editor/:date/:runId/:folder/slide/:index",  saveEditorSlide);

  app.get("/editor/:date/:folder",         (_req, res) => { res.send(renderEditorPage()); });
  app.get("/editor/:date/:runId/:folder",  (_req, res) => { res.send(renderEditorPage()); });

  if (options.scheduleEnabled) {
    cron.schedule(config.SCHEDULE_CRON, () => {
      if (triggerRun()) logger.info("Scheduled engine run started", { cron: config.SCHEDULE_CRON });
      else logger.warn("Scheduled run skipped — engine already running");
    }, { timezone: "Asia/Kolkata" });
    logger.info("Scheduler enabled", { cron: config.SCHEDULE_CRON });
  }

  const server = app.listen(config.PORT, config.HOST, () =>
    logger.info("Dashboard listening", { host: config.HOST, port: config.PORT, url: `http://${config.HOST}:${config.PORT}` })
  );

  server.on("error", (err) => logger.error("Dashboard server error", { error: String(err) }));
  return server;
}
