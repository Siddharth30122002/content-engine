export type ResearchSource = "reddit" | "google-trends" | "news";

export interface ResearchItem {
  id: string;
  source: ResearchSource;
  title: string;
  summary?: string;
  url?: string;
  subreddit?: string;
  publishedAt?: string;
  score?: number;
  comments?: number;
  trendTraffic?: string;
  tags: string[];
}

export interface RankedTopic {
  topic: string;
  angle: string;
  score: number;
  virality: number;
  educationalValue: number;
  indianRelevance: number;
  saveSharePotential: number;
  rationale: string;
  sourceIds: string[];
}

export interface CarouselSlide {
  heading: string;
  body: string;
  layout?: "cover" | "split" | "checklist" | "stat" | "quote" | "steps" | "recap";
  eyebrow?: string;
  callout?: string;
  stat?: string;
  bullets?: string[];
  icon?: "chart" | "rupee" | "shield" | "calendar" | "check" | "alert" | "bank" | "target";
}

/** Resolved design-system theme, persisted on generation so re-rendering a single slide later reproduces identical colors without recomputing. */
export interface RendererTheme {
  mode: "light" | "dark";
  colors: {
    bg: string;
    surface: string;
    surfaceMuted: string;
    border: string;
    borderStrong: string;
    ink: string;
    inkMuted: string;
    inkFaint: string;
    accent: string;
    accentInk: string;
    accentMuted: string;
    positive: string;
    negative: string;
    warning: string;
  };
}

export interface CarouselContent {
  title: string;
  slides: CarouselSlide[];
  caption: string;
  cta: string;
  hashtags: string[];
  visual?: {
    themeId?: string;
    templateFamily?: "explainer" | "checklist" | "myth-fact" | "news-breakdown" | "comparison" | "step-guide";
    tone?: string;
    /** Resolved by the design system at generation time — see src/design/theme.ts. */
    theme?: RendererTheme;
    artDirection?: {
      concept?: string;
      mood?: string;
      palette?: string[];
      typography?: string;
      composition?: string;
      motifs?: string[];
      texture?: string;
      dataVizStyle?: string;
      novelty?: string;
    };
  };
}

export interface GeneratedTopic {
  topic: RankedTopic;
  content: CarouselContent;
  outputDir: string;
  slides: string[];
  svgs: string[];
}

export interface EngineRunResult {
  runId: string;
  startedAt: string;
  finishedAt: string;
  outputDate: string;
  researchCount: number;
  rankedTopics: RankedTopic[];
  generated: GeneratedTopic[];
}

export interface EngineEvent {
  time: string;
  stage: "started" | "research" | "ranking" | "content" | "rendering" | "completed" | "failed";
  message: string;
  topic?: string;
}
