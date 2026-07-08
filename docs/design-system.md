# Stakeplot Carousel Design System

A complete rebuild of the carousel rendering engine: design tokens, a React
component library, seven slide templates, and a server-side rendering
pipeline that replaces the old randomized "design family" system entirely.

## What changed, and why

The old renderer (`src/renderer/template.html`, ~970 lines of CSS) picked
one of **9 randomized visual families** per topic — `atlas`, `poster`,
`ledger`, `terminal`, `editorial`, `studio`, `neon`, `blueprint`, `paper` —
each combined with a random frame, rhythm, density, and shape, plus a
randomly-generated 5-color palette, plus decorative motifs (slash bars,
orbital rings, ticker tape, micro bar-charts, "artifact" badges). That's
what made every carousel look like a different Canva template: **the
structure itself was randomized**, so nothing was recognizable as belonging
to one publication.

The new system fixes this by inverting the randomization: **structure is
now fixed, and only an accent hue varies** (see [Theme](#theme) below).
Every carousel uses the same grid, the same typography scale, the same
component set — that consistency is what makes output "instantly
recognizable as Stakeplot content" regardless of topic, the same way a
reader recognizes the NYT's layout without reading a byline.

## Architecture

```
src/design/
  tokens.ts              Design tokens: color, typography, spacing, radius, shadow, motion
  theme.ts                Resolves one Theme (light/dark + accent hue) per carousel
  renderSlide.tsx          Entry point: CarouselContent + slideIndex -> full HTML document
  components/
    Icon.tsx                8 monochrome outline icons, one stroke weight
    primitives.tsx           Headline, Subhead, Body, Eyebrow, Callout, BulletList,
                              StatDisplay, Quote, Divider, BrandHeader, ProgressDots, Footer
    charts.tsx                BarChart, Sparkline, ComparisonBars (real-data-only, see below)
    SlideShell.tsx             The fixed grid every slide uses: header -> content -> footer
  slides/
    templates.tsx                7 slide templates, one per CarouselSlide.layout value

src/renderer/
  generateCarousel.ts    Playwright pipeline: renders each slide via React SSR, screenshots it
  reRenderSlide.ts         Same pipeline, single-slide/full-carousel re-render for the editor
  editableElements.ts       DOM registry (data-el selectors) powering the freeform dashboard editor
```

**No JSON schema change.** `CarouselSlide` (heading/body/eyebrow/callout/
stat/bullets/icon/layout) is unchanged, so the Groq generation pipeline
needed zero modification — this was a pure rendering-layer rebuild. The AI
still never generates HTML; it produces the same structured JSON it always
did, and `src/design/` decides how every field becomes pixels.

## Design tokens

Everything traces back to `src/design/tokens.ts` — no component or template
hard-codes a color, size, or spacing value.

**Spacing** — an 8px-based scale (4/8/12/16/24/32/48/64/96/128px). Slide
margins are generous by construction: 76px sides, 72px top, 64px bottom —
before any internal whitespace is counted, that's already ~13% of width and
~10% of height reserved as pure margin.

**Typography** — one font stack (`Inter` falling back through the system
sans stack), differentiated by weight, size, and tracking rather than mixing
display faces. This is a deliberate premium choice: Apple, Stripe, and
Linear all express hierarchy through *discipline* in one family, not by
combining multiple exotic typefaces — and a system-first stack renders
identically wherever the Playwright build runs, with no missing-font risk.
Ten defined steps from `display` (128px, for hero statistics) down to
`caption` (16px, footer text); see the `type` export for exact values.

**Color** — two fixed neutral palettes (light/dark) plus semantic
positive/negative/warning colors. Per the brief ("accent colors should only
emphasize important information"), the AI-suggested art-direction palette
contributes **exactly one** thing: an accent hue, extracted from whichever
color in the AI's palette isn't greyscale (`theme.ts::resolveAccentHue`).
There is no code path that lets topic content vary any other token — that's
what keeps every carousel visually unified.

**Radius** — three sizes only (10/16/22px), no per-topic random shape
variants, no pill buttons, no sharp corners.

**Shadow** — soft elevation only (`0 8px 24px -8px rgba(...)`). The old
system used offset "sticker" shadows (`18px 18px 0 accentColor`) borrowed
from poster/badge design — that's a decorative flourish, not information,
and it's gone.

## Theme

`src/design/theme.ts::resolveTheme()` runs once per carousel (not per
slide, not per run):

1. **Accent hue** — pulled from the first non-greyscale color in the AI's
   `artDirection.palette`, falling back to a deterministic hash of the topic
   name, falling back to a default deep-teal brand hue. Never random per run.
2. **Light vs. dark** — chosen deterministically from the topic name (crash/
   loss/warning-type topics lean dark; guide/checklist-type topics lean
   light; otherwise a stable hash alternates so a run of several carousels
   doesn't produce five dark decks in a row).

The resolved theme is persisted in `content.json` (`visual.theme`) at
generation time, so re-rendering a single slide later in the dashboard
editor reproduces identical colors instead of recomputing (and potentially
drifting) from the topic name.

## Components

**Primitives** (`components/primitives.tsx`) are the smallest reusable
units — `<Headline>`, `<Subhead>`, `<Body>`, `<Eyebrow>`, `<Callout>`,
`<BulletList>`, `<StatDisplay>`, `<Quote>`, `<Divider>`, plus the structural
chrome (`<BrandHeader>`, `<ProgressDots>`, `<Footer>`). Every slide template
composes a slide from these — fixing a spacing bug in `<Eyebrow>` fixes it
on all seven templates at once.

**One card style, reused everywhere** — `cardStyle()` inside
`primitives.tsx` is the single visual definition for a boxed surface
(consistent radius, border, padding). `<Callout>` and each `<BulletList>`
item both use it, which is what the brief's "cards should share a common
visual language" means structurally, not just visually.

**Icons** (`components/Icon.tsx`) — 8 hand-drawn outline SVGs (rupee, chart,
shield, calendar, check, alert, bank, target), one 24×24 viewBox, one stroke
weight (1.75px), monochrome (`currentColor`/theme accent only). No icon
font, no external asset — guaranteed identical rendering in headless
Chromium with zero network dependency.

**Charts** (`components/charts.tsx`) — `BarChart`, `Sparkline`,
`ComparisonBars`. These are built (satisfying the brief's "design reusable
chart styles") but **not currently wired into any slide template**, on
purpose: the existing `CarouselSlide` JSON has no structured numeric-series
field (no before/after pair, no time series), and inventing placeholder
numbers just to show a chart would violate "if an illustration doesn't
improve understanding, remove it" — worse, it would visually imply a real
trend that isn't backed by real data. They're ready to use the moment the
content schema adds real series data (e.g. a comparison slide with two real
figures) — that's a natural, scoped follow-up, not a gap in this delivery.

## Slide templates

One React component per `CarouselSlide.layout` value — no new AI-facing
schema needed:

| `layout` | Template | Dominant focal point |
|---|---|---|
| `cover` | `CoverSlide` | The hook headline |
| `split` | `ExplainerSlide` | Headline + supporting body |
| `checklist` | `ChecklistSlide` | The bullet list |
| `stat` | `StatisticSlide` | The large number |
| `quote` | `QuoteSlide` | The quoted/corrected line |
| `steps` | `StepsSlide` | The numbered sequence |
| `recap` | `RecapSlide` | A condensed single takeaway block |

Every template's content is **vertically centered** in the content zone
(`SlideShell`'s `align="center"`), not top-pinned. Top-pinning short content
in a tall zone concentrated all the whitespace into one large gap at the
bottom, which read as an unfinished layout rather than intentional
breathing room — centering distributes it evenly above and below, which is
what makes generous whitespace look deliberate instead of accidental.

Per the brief's "one dominant focal point" rule: nothing on any template
competes with that slide's one job. A statistic slide's number is 128px;
its headline underneath is deliberately smaller (`headlineTight`, 52px) so
it reads as *explaining* the number, not competing with it.

## Rendering pipeline

`src/design/renderSlide.tsx::renderSlideDocument()` is the JSON→pixels
boundary: it takes `CarouselContent` + a slide index + a resolved theme,
picks the matching template, renders it via `ReactDOMServer.
renderToStaticMarkup`, and wraps the result in a minimal HTML document
(one `<style>` block with a CSS reset — everything else is inline styles on
the React tree, so there's no external stylesheet dependency).

`generateCarousel.ts` calls this once per slide and hands the resulting
HTML straight to `page.setContent()` — this **replaces** the old two-step
"load a static template, then run a browser-eval hydration script that
walks the DOM setting text content" approach. The new approach is simpler
(one function, one data flow, fully typed), easier to test (the HTML string
is deterministic given the same inputs), and matches the brief's "JSON
driven rendering... the frontend should decide how to render every
component" requirement literally: the render function's only inputs are
JSON and a theme.

## The freeform editor

The dashboard's drag/resize/retext editor (`editableElements.ts`) still
works against the new DOM: every primitive component sets a `data-el="..."`
attribute (`data-el="headline"`, `data-el="bullet-item"`, etc.), and
`FIXED_ELEMENT_DEFS` was rewritten to target those attributes instead of the
old CSS class names (`.mark`, `.kicker`, `h1`, `.statbox`, ...). The
decorative motif elements the old registry exposed for editing (slash bars,
orbital rings, ticker tape, micro-charts, "artifact" badges) are gone
because those elements no longer exist — they were exactly the kind of
ungrounded decoration the brief asks to eliminate.

## Accessibility & readability

- Text/background contrast is enforced by construction: `ink`/`inkMuted`/
  `inkFaint` are fixed-opacity variants of one color per mode, chosen to
  clear WCAG AA against both `bg` and `surface` in both themes.
- Tabular figures (`fontVariantNumeric: "tabular-nums"`) on every numeric
  display so statistics align predictably.
- No text ever sits directly on a busy background — every text block either
  sits on the flat `bg` color or inside a `surface`/`surfaceMuted` card with
  a defined border.
- Type sizes are large by web standards (27px body minimum) because this
  renders as a 1080×1350 image viewed at feed-thumbnail size as often as
  full-screen — legibility at small display sizes was a primary constraint,
  not an afterthought.

## Motion (future-proofing)

`tokens.ts` defines `motion.duration` and `motion.easing` tokens even though
today's pipeline only produces static PNG/SVG output. They exist now so
that a future animated-carousel or web-preview export path reads durations
and easings from the same token source instead of inventing new ones on
that day — "future-proof the design" from the brief, without shipping
unused animation code today.

## Scope notes

- The **JSON contract was intentionally not changed** to a `slide_type`-driven
  schema (statistic/comparison/timeline/etc. as distinct AI-facing types).
  The existing `layout` enum already maps cleanly to the requested template
  set, and changing the AI-facing schema would require touching the Groq
  generation prompt — out of scope for a rendering-engine rebuild, and a
  natural next step if the content team wants genuinely structured
  comparison/timeline data (not just repurposed bullets) driving those slide
  types.
- **React + SSR was added** (`react`, `react-dom`, `tsconfig.json` `jsx`
  settings) specifically to deliver literal reusable React components as
  requested, rendered server-side with `ReactDOMServer.renderToStaticMarkup`
  — no client-side React runtime ships anywhere; output is static HTML
  screenshotted by Playwright, exactly as before.
