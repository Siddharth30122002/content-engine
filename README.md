# Finance Content Engine

Automated Indian finance Instagram carousel generator. Researches live trends and news, picks the best 3 topics with Groq AI, writes rich structured slide content, and renders stunning 1080×1350 PNG carousels — all from a single click in a production-ready web dashboard.

---

## What it does

1. **Researches** trending Indian finance topics from 12 RSS feeds, 8 Reddit communities, and Google Trends India
2. **Ranks** the top 3 topics with Groq, enforcing diversity (one news-based, one explainer, one practical guide)
3. **Generates** a 7-slide carousel per topic: structured slide fields (heading, body, eyebrow, bullets, stat, callout, icon), caption, CTA, and hashtags — all with specific Indian context (₹ numbers, SEBI/RBI/NSE references, named products)
4. **Renders** PNG slides via Playwright/Chromium using a procedural design system with 9 distinct visual families and topic-specific color palettes
5. **Indexes** every generated post into Postgres (shared with the `X-scraper` and `reddit-monitor` apps) for fast date-filtered listing and deletion
6. **Serves** a dark-themed dashboard to preview, filter by date, copy captions, download ZIPs, schedule/reschedule to Instagram via Buffer, delete old posts, and trigger runs on demand

---

## Setup

```bash
npm install
npx playwright install chromium
cp .env.example .env
```

Set `GROQ_API_KEY` in `.env`. Everything else has sensible defaults.

### Database (shared with X-scraper and reddit-monitor)

Generated posts are indexed into the **same Postgres database** as the `X-scraper` and `reddit-monitor` apps (`x_engagement_dashboard`), in a dedicated `ContentPost` table — no collision with those apps' tables.

The database itself is started from X-scraper's docker-compose (there's no separate one here):

```bash
cd ../X-scraper && docker compose up -d
```

Then generate the Prisma client for content-engine:

```bash
npm run prisma:generate
```

Schema changes: this repo's `prisma/migrations/` only contains content-engine's own migrations. Since the DB is shared, do **not** run `prisma migrate dev` here — it will detect the other apps' tables as "drift" and offer to reset the whole schema. Instead, write the migration SQL by hand, apply it with `psql`/`docker exec`, then run `npx prisma migrate resolve --applied <migration_name>` to register it.

---

## Running

### Dashboard (recommended)

```bash
npm run dashboard
```

Open `http://127.0.0.1:3000` and click **Run engine**.

### One-shot (terminal only)

```bash
npm run run:once
```

### Dashboard + cron scheduler

```bash
npm run dev -- --schedule
```

Runs on the cron defined by `SCHEDULE_CRON` (default: `0 9 * * *` = 9 AM IST daily).

---

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `GROQ_API_KEY` | **required** | Groq API key |
| `GROQ_MODEL` | `llama-3.3-70b-versatile` | Groq model for ranking + content |
| `DATABASE_URL` | **required** | Postgres connection string — shared with `X-scraper`/`reddit-monitor` (`x_engagement_dashboard`) |
| `CLOUDINARY_CLOUD_NAME` | — | Cloudinary product environment name |
| `CLOUDINARY_API_KEY` | — | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | — | Cloudinary API secret |
| `CLOUDINARY_FOLDER` | `finance-content-engine` | Folder used for uploaded slides |
| `BUFFER_API_KEY` | — | Buffer personal API key with post permissions |
| `BUFFER_INSTAGRAM_CHANNEL_ID` | — | Buffer channel ID for the Instagram account |
| `BRAND_HANDLE` | `@yourfinancepage` | Shown on every slide |
| `OUTPUT_DIR` | `output` | Root folder for generated PNG/JSON |
| `SCHEDULE_CRON` | `0 9 * * *` | Cron expression for `--schedule` mode |
| `PORT` | `3000` | Dashboard HTTP port |
| `HOST` | `127.0.0.1` | Dashboard bind address |
| `REDDIT_USER_AGENT` | `finance-content-engine/1.0` | Reddit API user agent |
| `MAX_REDDIT_POSTS_PER_SUB` | `25` | Posts fetched per subreddit per sort |
| `MAX_NEWS_ITEMS_PER_FEED` | `25` | Articles fetched per RSS feed |
| `DRY_RUN` | `false` | (Reserved for future use) |

---

## Output structure

```
output/
└── YYYY-MM-DD/
    └── run-HHMMSS-ms/
        ├── run-summary.json          ← full run metadata + scores
        └── topic-slug/
            ├── slide-1.png
            ├── slide-2.png
            ├── slide-3.png
            ├── slide-4.png
            ├── slide-5.png
            ├── slide-6.png
            ├── slide-7.png
            ├── content.json          ← full slide content + art direction
            ├── caption.txt           ← ready-to-paste Instagram caption + hashtags
            ├── editor-state.json     ← element geometry for the freeform editor
            └── schedule-status.json  ← present once scheduled/rescheduled — Buffer + Cloudinary result
```

Every topic folder generated here is also mirrored into the `ContentPost` table in Postgres (see [Database](#database-shared-with-x-scraper-and-reddit-monitor) above) — the DB row is what powers date filtering and deletion in the dashboard, while the files on disk remain the source of truth for the actual images/content.

---

## Database schema

One `ContentPost` row per generated topic folder, keyed by `outputDir` (the path relative to `OUTPUT_DIR`, e.g. `2026-07-10/run-110739-132/building-a-1-crore-corpus-with-sip`):

| Field | Description |
|---|---|
| `date`, `runId`, `folder` | Mirror the on-disk folder structure |
| `outputDir` | Unique key tying the row back to its files on disk |
| `title`, `angle`, `rationale` | From the ranked topic |
| `score`, `virality`, `educationalValue`, `indianRelevance`, `saveSharePotential` | Ranking scores, shown as badges in the dashboard |
| `caption` | Kept in sync with `caption.txt` on every save/regenerate |
| `scheduleStatus` | `NONE` \| `SCHEDULED` \| `ERROR` |
| `scheduledAt`, `scheduledAtIndia` | UTC and India-local scheduled time |
| `bufferPostId`, `bufferStatus`, `bufferChannelId` | Buffer's post reference, used to reschedule later |
| `cloudinaryUrls` | The uploaded slide URLs, in carousel order |
| `scheduleError` | Populated when scheduling/rescheduling fails |

Writes to this table are **write-through and best-effort**: generation, scheduling, rescheduling, and caption saves all write to disk first (or as the primary action) and then sync the DB row. A DB write failure is logged but never fails the underlying operation — the files on disk are always the durable source of truth. **Deletion is the one exception**: it removes the DB row first and only deletes on-disk files if that succeeds, so a partial failure never leaves files gone with a DB row still pointing at them.

---

## Research sources

### News RSS (12 feeds)
- Yahoo Finance
- Moneycontrol (Business + Markets)
- Economic Times (Markets + Wealth + Mutual Funds)
- Livemint (Money + Markets)
- Business Standard (Finance + Markets)
- Financial Express Market
- NDTV Profit

Articles are deduplicated by title hash across feeds. Indian-sourced articles are boosted in ranking.

### Reddit (8 communities)
- `r/IndiaInvestments` ← primary India signal
- `r/IndiaPersonalFinance` ← primary India signal
- `r/indiainvesting`
- `r/personalfinance`
- `r/investing`
- `r/stocks`
- `r/financialindependence`
- `r/mutualfunds`

Each subreddit is fetched across three sorts (`hot`, `top`, `comments`) for the past week, then deduplicated.

### Google Trends India
Live trending searches RSS (`geo=IN`) filtered for finance keywords. When the live feed fails, 10 diverse evergreen seed topics are used (e.g. "How to build a ₹1 crore corpus with SIP", "Section 80C investments ranked by returns").

---

## Topic ranking

Groq picks **3 topics** from up to 150 research signals with enforced diversity:

| Slot | Type | Description |
|---|---|---|
| 1 | News-based | A specific current development Indians are discussing |
| 2 | Explainer | Counter-intuitive or non-obvious angle on a finance concept |
| 3 | Practical guide | Checklist, comparison, or step-by-step with concrete numbers |

Each topic is scored on: **virality**, **educational value**, **Indian relevance**, and **save/share potential**. Scores are shown in the dashboard and stored in `run-summary.json`.

Generic, vague, or overused topics (e.g. "Mutual Funds 101", "Why saving is important") are explicitly rejected by the prompt. Topics must contain at least 3 specific facts, named products, or regulations.

---

## Slide content structure

Each carousel is 7 slides with a fixed layout sequence:

| Slide | Layout | Purpose |
|---|---|---|
| 1 | `cover` | Hook — bold claim or question, surprising callout |
| 2 | `split` | Problem/context — specific Indian data and framing |
| 3 | `checklist` | Framework or key facts — 4–5 specific bullet points |
| 4 | `stat` | The headline number — ₹ or % with explanation |
| 5 | `quote` | Myth, warning, or counter-intuitive insight |
| 6 | `steps` | Action plan — 4–5 concrete steps with named products |
| 7 | `recap` | Key takeaways + save/share CTA |

Every slide has: `heading`, `body`, `eyebrow`, `layout`, `icon`. Slides 3, 6, 7 always have `bullets`. Slide 4 always has a `stat`. Slides 1, 2, 4, 5, 7 always have a `callout`.

---

## Design system

Each carousel gets a **unique visual identity** generated from two inputs:

1. **Topic name hash** → base hue (golden-angle distribution ensures distinct colours for different topics)
2. **Run ID + theme index** → design family, frame, density, shape, rhythm

### The 9 design families

| Family | Aesthetic | Best for |
|---|---|---|
| `atlas` | Conic orbital, geometric dark | Market / macro topics |
| `poster` | Bold block, newspaper typography | News breakdowns |
| `ledger` | Accounting paper grid, precise | Tax / compliance topics |
| `terminal` | Bloomberg dark, monospace, dense | Data-heavy explainers |
| `editorial` | Magazine column, refined | Long-form explainers |
| `studio` | Frosted glass, premium SaaS | Wealth / investment topics |
| `neon` | Electric glow, cyberpunk fintech | Fintech / crypto / UPI |
| `blueprint` | Engineering diagram, annotated | Structural/framework topics |
| `paper` | Clean white, print newspaper | Evergreen education content |

**Guaranteed variety within a run:** each of the 3 topics in a single run is assigned a different family offset, so no two carousels in one batch look alike.

**Topic-specific colour palettes:** when the AI provides a valid hex palette, it is used. Otherwise, a harmonious 5-colour palette is generated from the topic name using the golden angle (~137.5°) for hue separation — same topic always gets the same brand hue, but shades and accent picks vary between runs.

### What the design system controls per slide

- Background gradient / texture type
- Colour palette (background, surface, ink, 3 accent colours)
- Typography stack (modern / editorial / mono / premium / display)
- Frame decoration (edge-index / folio / instrument / gallery / terminal / tear-sheet / grid / ruled)
- Layout rhythm (asymmetric / stacked / modular / compressed / wide / centered)
- Density (airy / balanced / dense)
- Shape (slab / pill / notch / ticket / plate / sharp)
- Motif labels (topic-specific labels shown on decorative elements)
- Glow, shadow, and texture intensity

All design parameters are stored in `content.json` under `visual.rendererDesign` for reproducibility.

---

## Dashboard features

- **Dark UI** — production-ready at `http://127.0.0.1:3000`
- **Live engine status** — idle / running (animated) / failed with colour-coded pill
- **Real-time event feed** — shows each pipeline stage (research → ranking → content → rendering → completed)
- **Run metadata panel** — last finish time, research signal count, topics generated
- **Score badges per topic** — Score, Virality, Educational, India relevance, Save potential
- **Topic angle** — the specific content angle shown under the topic title
- **Slide grid** — all 7 slides in a compact thumbnail grid per topic
- **Lightbox** — click any slide to view full-size (press Escape to close)
- **Caption editor** — displays `caption.txt` on each post, with copy, manual edit/save, and AI regeneration controls
- **Download ZIP** — all 7 PNGs + `content.json` + `caption.txt` in one archive
- **Content JSON** — open raw content in new tab
- **Schedule carousel** — choose an India-time date, upload slides to Cloudinary in order, and schedule them on the configured Instagram channel through Buffer
- **Reschedule carousel** — once a post is scheduled, a **Reschedule** button appears to move it to a new date/time via Buffer's `editPost` mutation, without re-uploading images or changing the caption
- **Delete post** — permanently removes a post's images/JSON from disk and its row from Postgres, with a confirmation prompt; use this to reclaim disk space from old runs
- **Date filter** — a dropdown above the run history filters the entire view down to a single date, backed by the shared Postgres index
- **Auto-refresh** — polls every 2.5 seconds while running
- **Date grouping** — runs grouped by IST date, newest first, collapsible sections

Captions are editable until the post is successfully scheduled in Buffer. Manual saves update both `caption.txt` and `content.json`; AI regeneration rewrites the caption, CTA, and hashtags from the existing slide content. Both writes are also mirrored into the `ContentPost.caption` column in Postgres.

---

## Carousel editor

Every generated topic has an **Edit** button that opens a freeform slide editor at `/editor/<date>/<run>/<topic>`:

- **Canvas** — the rendered slide is the canvas background; every heading, body, callout, stat, bullet, and decorative shape is a draggable/resizable overlay captured at render time (`editor-state.json`)
- **Insert toolbar** — add new **text**, **box**, **badge**, **circle**, and **line** elements to any slide; they render into the final PNG on save
- **Move & resize** — drag any element, or use the corner handles; exact X/Y/W/H available in the properties panel
- **Inline text editing** — double-click any text element to edit it in place; edited elements show a live preview until saved
- **Typography** — font size, weight (400–900), alignment, line height, letter spacing
- **Colours** — colour pickers for text and fill, plus one-click swatches from the carousel's own design palette (accents, background, ink) so edits stay on-brand
- **Effects** — corner radius, rotation, and opacity per element
- **Layers** — bring to front / send to back, duplicate any element; delete decorative elements and restore them from the "Hidden elements" list
- **Keyboard shortcuts** — arrow keys nudge (Shift = 10px), Delete removes, Cmd/Ctrl+D duplicates, Escape deselects
- **Save slide** — re-renders that slide's PNG via Playwright with your edits applied; text edits are also written back to `content.json` and `caption.txt` stays consistent
- **Slide rail** — thumbnails of all 7 slides; unsaved changes are guarded before switching
- **Download ZIP** — grab the updated carousel directly from the editor

Editing works per-slide and is non-destructive: element geometry lives in `editor-state.json` beside the PNGs, so you can re-edit any time.

---

## Development

```bash
# Live reload (tsx watch)
npm run dev

# Type check
npm run typecheck

# Build to dist/
npm run build

# Run built output
npm start
```

---

## Notes

- Reddit uses public JSON endpoints — no API key required, but subject to rate limiting
- Google Trends RSS occasionally returns empty; the engine falls back to 10 diverse evergreen seed topics automatically
- Slides are rendered at exactly 1080×1350px (Instagram portrait format) at 1× device scale
- The content explicitly avoids personalised financial advice; carousels are educational only
- `caption.txt` ends with "Not financial advice — do your own research before investing"

---

## Instagram carousel scheduling

The dashboard can schedule a completed carousel to Instagram through Cloudinary and Buffer. Cloudinary hosts the generated PNG files at public URLs, and Buffer uses those URLs to publish the images as one Instagram carousel.

### Scheduling flow

1. The content engine generates the carousel content, caption, and numbered PNG files.
2. The dashboard checks that the post has a non-empty caption and between 2 and 10 valid PNG slides.
3. A **Schedule** button appears only after those checks pass.
4. Clicking **Schedule** opens a popup where the publication date and time are entered in India time (`Asia/Kolkata`, UTC+05:30).
5. The server converts the selected India time to an ISO 8601 UTC timestamp for Buffer.
6. The server reads the numbered PNG files from the selected post and uploads them to Cloudinary one at a time in ascending slide order.
7. The returned Cloudinary URLs are added to Buffer's ordered `assets` array without sorting or rearranging them.
8. Buffer receives the caption, Instagram channel ID, UTC publication time, ordered image URLs, and Instagram post metadata.
9. After Buffer confirms creation, the app saves the Buffer post ID and returned status locally.
10. The dashboard refreshes and displays the post as **Scheduled**.

Buffer receives Instagram metadata equivalent to:

```json
{
  "instagram": {
    "type": "post",
    "shouldShareToFeed": true
  }
}
```

Multiple ordered image assets combined with the Instagram `post` type produce an Instagram carousel.

### Rescheduling flow

Once a post is scheduled, its **Schedule** button is replaced by a **Reschedule** button:

1. Clicking **Reschedule** opens the same popup, prefilled with the currently scheduled India time.
2. On submit, the server calls Buffer's `editPost` mutation with the existing `bufferPostId` and the new `dueAt` — no re-upload to Cloudinary and no caption change, only the scheduled time moves.
3. `schedule-status.json` and the `ContentPost` row are updated with the new time and Buffer's response.
4. Rescheduling a post that was never scheduled (no `bufferPostId` on file) is rejected before any Buffer request is made, with the error "This post has not been scheduled yet — schedule it first."

### Required generated outputs

Each post must have its own output directory containing:

```text
<topic>/
├── content.json
├── caption.txt
├── slide-1.png
├── slide-2.png
├── ...
└── slide-N.png
```

The scheduler requires:

| Output | Requirement |
|---|---|
| `content.json` | Valid JSON containing a `slides` array |
| `caption.txt` | Must exist and contain non-whitespace text |
| `slide-1.png` through `slide-N.png` | Every numbered file represented by the `slides` array must exist, be a file, and be non-empty |
| Slide count | Between 2 and 10 images, matching Instagram carousel limits |

Files such as `editor-state.json` and the generated SVG files support editing and downloads but are not sent to Buffer.

### Slide-order guarantee

Slide order is treated as part of the post and is never inferred from directory listing order.

The scheduler uses the `content.json` slides array only to determine the number of slides. It then builds the exact ordered file list:

```text
slide-1.png
slide-2.png
slide-3.png
...
slide-N.png
```

Each file is uploaded sequentially. Every Cloudinary URL is appended immediately to the same array, and that array is mapped directly to Buffer's ordered `assets` input. No sorting, parallel result collection, or filename discovery occurs between these steps.

Therefore the order remains:

```text
Editor/display order
    -> numbered PNG order
    -> Cloudinary upload result order
    -> Buffer asset order
    -> Instagram carousel order
```

Saving a slide in the editor replaces its corresponding numbered PNG, so scheduling always uses the latest saved version of that slide. Unsaved browser edits are not included; save the edited slide before scheduling.

### Configuration

Add the following values to `.env`:

```dotenv
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_cloudinary_api_key
CLOUDINARY_API_SECRET=your_cloudinary_api_secret
CLOUDINARY_FOLDER=finance-content-engine

BUFFER_API_KEY=your_buffer_personal_api_key
BUFFER_INSTAGRAM_CHANNEL_ID=your_buffer_instagram_channel_id
```

Configuration details:

| Variable | Purpose |
|---|---|
| `CLOUDINARY_CLOUD_NAME` | Identifies the Cloudinary product environment |
| `CLOUDINARY_API_KEY` | Authenticates Cloudinary upload requests |
| `CLOUDINARY_API_SECRET` | Signs uploads on the server; never expose this in browser code |
| `CLOUDINARY_FOLDER` | Optional destination folder for uploaded carousel images |
| `BUFFER_API_KEY` | Buffer personal API key with permission to create posts |
| `BUFFER_INSTAGRAM_CHANNEL_ID` | ID of the connected Instagram channel that should receive every scheduled carousel |

The Buffer channel must be an Instagram channel connected to the Buffer account associated with `BUFFER_API_KEY`.

### Scheduling from the dashboard

1. Start the dashboard with `npm run dashboard`.
2. Generate a new carousel or open a previously completed run.
3. Make any required slide edits and save each edited slide.
4. Click **Schedule** on the exact post to publish (or **Reschedule** if it's already scheduled).
5. Select a future date and time in India time.
6. Click **Schedule** (or **Reschedule**) in the popup and wait for confirmation.

The requested time must be at least one minute in the future. The popup works in India time, while Buffer receives the corresponding UTC value. For example:

```text
India time: 2026-07-10 18:30 IST
Buffer UTC: 2026-07-10T13:00:00.000Z
```

### Schedule status output

After the selected time passes validation, the scheduling attempt writes `schedule-status.json` inside the selected post directory. Invalid or past times are rejected before uploads begin and do not create a status file.

A successful result contains:

```json
{
  "status": "scheduled",
  "scheduledAt": "2026-07-10T13:00:00.000Z",
  "scheduledAtIndia": "2026-07-10T18:30",
  "bufferPostId": "buffer_post_id",
  "bufferStatus": "scheduled",
  "bufferChannelId": "instagram_channel_id",
  "cloudinaryUrls": [
    "https://res.cloudinary.com/.../slide-1.png",
    "https://res.cloudinary.com/.../slide-2.png"
  ],
  "updatedAt": "2026-07-03T10:00:00.000Z"
}
```

The `cloudinaryUrls` array is persisted in the exact order sent to Buffer.

A failed result contains:

```json
{
  "status": "error",
  "scheduledAt": "2026-07-10T13:00:00.000Z",
  "scheduledAtIndia": "2026-07-10T18:30",
  "error": "Clear failure message",
  "updatedAt": "2026-07-03T10:00:00.000Z"
}
```

An error status is never displayed as Scheduled. The dashboard shows the failure message and leaves the **Schedule** button available for another attempt.

### Validation and failure behavior

Scheduling stops and reports an error when:

- The caption is missing or empty.
- `content.json` is missing or invalid.
- The carousel contains fewer than 2 or more than 10 slides.
- Any expected numbered PNG is missing, empty, or not a file.
- The selected time is invalid or is not sufficiently far in the future.
- A required Cloudinary or Buffer environment variable is missing.
- A Cloudinary upload fails.
- Buffer rejects the Instagram post or returns no post ID.
- The same post is already being scheduled by another request.
- The post has already been successfully scheduled.

The app writes `status: "scheduled"` only after Buffer returns a post ID. If an upload or Buffer request fails, it writes `status: "error"` and preserves the failure message for the dashboard.

Cloudinary uploads completed before a later failure may remain in the configured Cloudinary folder. They are not treated as a scheduled post and can be removed from Cloudinary if no longer needed.

### Deleting a post

Every topic card has a **Delete** button. Clicking it prompts for confirmation, then:

1. `DELETE /api/posts/:date/:folder` (or `/:date/:runId/:folder`) deletes the `ContentPost` row from Postgres.
2. Only if that succeeds, the entire topic folder (`content.json`, `caption.txt`, `editor-state.json`, `schedule-status.json`, all PNGs/SVGs) is removed from disk with `fs.rm(..., { recursive: true, force: true })`.
3. This is irreversible — there is no undo. Scheduling a post to Instagram through Buffer beforehand is unaffected by deleting the local post; delete only removes the local record and files.

Deleting is blocked (409) while the same post is mid-schedule/mid-reschedule, to avoid racing a Buffer request against a delete.

### Relevant implementation files

| File | Responsibility |
|---|---|
| `prisma/schema.prisma` | `ContentPost` table definition (shared Postgres database) |
| `src/db/prisma.ts` | Prisma client singleton |
| `src/db/contentPosts.ts` | Write-through DB sync: upsert on generation, schedule/reschedule status, caption updates, delete |
| `src/publishing/scheduler.ts` | Readiness validation, India-time conversion, ordered Cloudinary uploads, Buffer `createPost`/`editPost` mutations, and status persistence (disk + DB) |
| `src/server/dashboard.ts` | Schedule/reschedule/delete button visibility, popup UI, date filter, API routes, request locking, and dashboard status display |
| `src/utils/config.ts` | Database, Cloudinary, and Buffer environment configuration |
| `.env.example` | Credential, database, and channel configuration template |
