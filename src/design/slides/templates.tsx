import React from "react";
import type { CarouselSlide } from "../../types/index.js";
import { Icon } from "../components/Icon.js";
import {
  Body,
  Callout,
  BulletList,
  Divider,
  Eyebrow,
  Headline,
  Quote,
  StatDisplay,
  Subhead,
  type ThemeProps,
} from "../components/primitives.js";
import { SlideShell } from "../components/SlideShell.js";

/**
 * Slide templates — one component per `CarouselSlide.layout` value, so the
 * existing AI-generated JSON contract (heading/body/eyebrow/callout/stat/
 * bullets/icon/layout) needs no schema change to drive an entirely new
 * visual system. Each template's only job is choosing WHICH primitives to
 * show and how to arrange them; none of them define their own colors,
 * type sizes, or spacing — those all come from the shared token system.
 *
 * Every template follows the brief's "one dominant focal point" rule:
 * Cover → the headline. Statistic → the number. Quote → the quoted line.
 * Checklist/Steps → the list (headline shrinks to make room). Nothing
 * competes with the slide's one job.
 */

export interface EnrichedSlide extends CarouselSlide {
  eyebrow: string;
  bullets: string[];
  icon: NonNullable<CarouselSlide["icon"]>;
}

export interface SlideTemplateProps extends ThemeProps {
  brand: string;
  index: number;
  total: number;
  footerLeft: string;
  footerRight: string;
  slide: EnrichedSlide;
}

const shellProps = (props: SlideTemplateProps, align: "center" | "start") => ({
  colors: props.colors,
  brand: props.brand,
  index: props.index,
  total: props.total,
  footerLeft: props.footerLeft,
  footerRight: props.footerRight,
  align,
});

/** Cover — the hook slide. One idea, centered, nothing else competing for attention. */
export function CoverSlide(props: SlideTemplateProps) {
  const { colors, slide } = props;
  return (
    <SlideShell {...shellProps(props, "center")}>
      <Eyebrow colors={colors} icon={slide.icon}>{slide.eyebrow}</Eyebrow>
      <Headline colors={colors} maxWidth={880}>{slide.heading}</Headline>
      {slide.body && <Subhead colors={colors} maxWidth={720}>{slide.body}</Subhead>}
      {slide.callout && <Callout colors={colors}>{slide.callout}</Callout>}
    </SlideShell>
  );
}

/** Explainer (layout: split) — context/explanation. */
export function ExplainerSlide(props: SlideTemplateProps) {
  const { colors, slide } = props;
  return (
    <SlideShell {...shellProps(props, "center")}>
      <Eyebrow colors={colors} icon={slide.icon}>{slide.eyebrow}</Eyebrow>
      <Headline colors={colors} size="tight" maxWidth={820}>{slide.heading}</Headline>
      {slide.body && <Body colors={colors} maxWidth={760}>{slide.body}</Body>}
      {slide.callout && <Callout colors={colors}>{slide.callout}</Callout>}
    </SlideShell>
  );
}

/** Checklist — the list IS the content; headline is short framing above it. */
export function ChecklistSlide(props: SlideTemplateProps) {
  const { colors, slide } = props;
  return (
    <SlideShell {...shellProps(props, "center")}>
      <Eyebrow colors={colors} icon={slide.icon}>{slide.eyebrow}</Eyebrow>
      <Headline colors={colors} size="tight" maxWidth={820}>{slide.heading}</Headline>
      {slide.body && <Body colors={colors} maxWidth={760}>{slide.body}</Body>}
      <BulletList colors={colors} items={slide.bullets} />
    </SlideShell>
  );
}

/** Statistic — the number is the entire point of the slide. */
export function StatisticSlide(props: SlideTemplateProps) {
  const { colors, slide } = props;
  return (
    <SlideShell {...shellProps(props, "center")}>
      <Eyebrow colors={colors} icon={slide.icon}>{slide.eyebrow}</Eyebrow>
      {slide.stat && <StatDisplay colors={colors} value={slide.stat} />}
      <Headline colors={colors} size="tight" maxWidth={800}>{slide.heading}</Headline>
      {slide.body && <Body colors={colors} maxWidth={720}>{slide.body}</Body>}
      {slide.callout && <Callout colors={colors}>{slide.callout}</Callout>}
    </SlideShell>
  );
}

/** Quote — myth-bust / opinion / misconception-correction moments. */
export function QuoteSlide(props: SlideTemplateProps) {
  const { colors, slide } = props;
  return (
    <SlideShell {...shellProps(props, "center")}>
      <Eyebrow colors={colors} icon={slide.icon}>{slide.eyebrow}</Eyebrow>
      <Quote colors={colors}>{slide.heading}</Quote>
      {slide.body && <Body colors={colors} maxWidth={740}>{slide.body}</Body>}
      {slide.callout && <Callout colors={colors}>{slide.callout}</Callout>}
    </SlideShell>
  );
}

/** Steps — sequential actions. Same list primitive as Checklist; the numbers carry the "in order" meaning. */
export function StepsSlide(props: SlideTemplateProps) {
  const { colors, slide } = props;
  return (
    <SlideShell {...shellProps(props, "center")}>
      <Eyebrow colors={colors} icon={slide.icon}>{slide.eyebrow}</Eyebrow>
      <Headline colors={colors} size="tight" maxWidth={820}>{slide.heading}</Headline>
      {slide.body && <Body colors={colors} maxWidth={760}>{slide.body}</Body>}
      <BulletList colors={colors} items={slide.bullets} />
    </SlideShell>
  );
}

/** Recap — closing summary/CTA slide. Bullets render as one tight block (not separate cards) to read as a single condensed takeaway rather than another checklist. */
export function RecapSlide(props: SlideTemplateProps) {
  const { colors, slide } = props;
  return (
    <SlideShell {...shellProps(props, "center")}>
      <Eyebrow colors={colors} icon={slide.icon}>{slide.eyebrow}</Eyebrow>
      <Headline colors={colors} size="tight" maxWidth={820}>{slide.heading}</Headline>
      {slide.body && <Subhead colors={colors} maxWidth={720}>{slide.body}</Subhead>}
      {slide.bullets.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 18, maxWidth: 780 }}>
          <Divider colors={colors} />
          {slide.bullets.map((item, i) => (
            <div key={i} style={{ display: "flex", alignItems: "flex-start", gap: 14 }}>
              <Icon name="check" size={22} color={colors.accent} />
              <span style={{ fontFamily: "inherit", fontSize: 24, fontWeight: 550, lineHeight: 1.35, color: colors.ink }}>
                {item}
              </span>
            </div>
          ))}
        </div>
      )}
      {slide.callout && <Callout colors={colors}>{slide.callout}</Callout>}
    </SlideShell>
  );
}

export const SLIDE_TEMPLATES: Record<
  NonNullable<CarouselSlide["layout"]>,
  (props: SlideTemplateProps) => React.ReactElement
> = {
  cover: CoverSlide,
  split: ExplainerSlide,
  checklist: ChecklistSlide,
  stat: StatisticSlide,
  quote: QuoteSlide,
  steps: StepsSlide,
  recap: RecapSlide,
};
