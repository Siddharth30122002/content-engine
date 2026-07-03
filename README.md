# Finance Content Engine

Automated Indian finance Instagram carousel generator. Researches live trends and news, picks the best 3 topics with Groq AI, writes rich structured slide content, and renders stunning 1080×1350 PNG carousels — all from a single click in a production-ready web dashboard.

---

## What it does

1. **Researches** trending Indian finance topics from 12 RSS feeds, 8 Reddit communities, and Google Trends India
2. **Ranks** the top 3 topics with Groq, enforcing diversity (one news-based, one explainer, one practical guide)
3. **Generates** a 7-slide carousel per topic: structured slide fields (heading, body, eyebrow, bullets, stat, callout, icon), caption, CTA, and hashtags — all with specific Indian context (₹ numbers, SEBI/RBI/NSE references, named products)
4. **Renders** PNG slides via Playwright/Chromium using a procedural design system with 9 distinct visual families and topic-specific color palettes
5. **Serves** a dark-themed dashboard to preview, copy captions, download ZIPs, and trigger runs on demand

---

## Setup

```bash
npm install
npx playwright install chromium
cp .env.example .env
```

Set `GROQ_API_KEY` in `.env`. Everything else has sensible defaults.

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
            └── caption.txt           ← ready-to-paste Instagram caption + hashtags
```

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
- **Copy Caption** — fetches `caption.txt` and copies to clipboard with one click
- **Download ZIP** — all 7 PNGs + `content.json` + `caption.txt` in one archive
- **Content JSON** — open raw content in new tab
- **Auto-refresh** — polls every 2.5 seconds while running
- **Date grouping** — runs grouped by IST date, newest first, collapsible sections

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
