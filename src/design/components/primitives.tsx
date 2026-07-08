import React from "react";
import type { ColorTokens } from "../tokens.js";
import { fontFamily, radius, space, type } from "../tokens.js";
import { Icon, type IconName } from "./Icon.js";

/**
 * Primitive components — the smallest reusable visual units. Every slide
 * template composes a slide from these; no template writes raw styled
 * <div>s. This is what "reusable across all carousel types" means in
 * practice: fixing a spacing bug in <Eyebrow> fixes it on every slide type
 * at once.
 */

export interface ThemeProps {
  colors: ColorTokens;
}

// ── Structural chrome (header / footer / progress) ─────────────────────

export function BrandHeader({ colors, brand }: ThemeProps & { brand: string }) {
  return (
    <div
      data-el="brand"
      style={{ display: "flex", alignItems: "center", gap: space[3] }}
    >
      <div
        data-el="brand-mark"
        style={{
          width: 30,
          height: 30,
          borderRadius: radius.sm - 2,
          background: colors.ink,
          color: colors.bg,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontFamily: fontFamily.sans,
          fontWeight: 800,
          fontSize: 15,
          flexShrink: 0,
        }}
      >
        S
      </div>
      <span
        data-el="brand-text"
        style={{
          fontFamily: fontFamily.sans,
          fontSize: type.caption.size,
          fontWeight: 700,
          letterSpacing: "0.02em",
          color: colors.inkMuted,
        }}
      >
        {brand}
      </span>
    </div>
  );
}

/** Minimal dot progress indicator — replaces the old "N / total" counter box, which competed visually with the headline. Dots communicate position without demanding to be read. */
export function ProgressDots({ colors, total, index }: ThemeProps & { total: number; index: number }) {
  return (
    <div data-el="progress" style={{ display: "flex", alignItems: "center", gap: 6 }}>
      {Array.from({ length: total }).map((_, i) => (
        <div
          key={i}
          style={{
            width: i === index ? 20 : 6,
            height: 6,
            borderRadius: radius.full,
            background: i === index ? colors.accent : colors.border,
            transition: "none",
          }}
        />
      ))}
    </div>
  );
}

export function Footer({
  colors,
  left,
  right,
}: ThemeProps & { left: string; right: string }) {
  return (
    <div
      data-el="footer"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: space[4],
        paddingTop: space[4],
        borderTop: `1px solid ${colors.border}`,
      }}
    >
      <span
        data-el="footer-left"
        style={{
          fontFamily: fontFamily.sans,
          fontSize: type.caption.size,
          fontWeight: type.caption.weight,
          color: colors.inkFaint,
        }}
      >
        {left}
      </span>
      <span
        data-el="footer-right"
        style={{
          fontFamily: fontFamily.sans,
          fontSize: type.caption.size,
          fontWeight: 700,
          color: colors.accent,
        }}
      >
        {right}
      </span>
    </div>
  );
}

// ── Text primitives ──────────────────────────────────────────────────────

export function Eyebrow({ colors, icon, children }: ThemeProps & { icon?: IconName; children: string }) {
  return (
    <div data-el="eyebrow" style={{ display: "flex", alignItems: "center", gap: space[2] }}>
      {icon && <Icon name={icon} size={18} color={colors.accent} />}
      <span
        style={{
          fontFamily: fontFamily.sans,
          fontSize: type.label.size,
          fontWeight: type.label.weight,
          letterSpacing: type.label.tracking,
          textTransform: "uppercase",
          color: colors.accent,
        }}
      >
        {children}
      </span>
    </div>
  );
}

export function Headline({
  colors,
  size = "default",
  maxWidth,
  children,
}: ThemeProps & { size?: "default" | "tight"; maxWidth?: number; children: string }) {
  const scale = size === "tight" ? type.headlineTight : type.headline;
  return (
    <h1
      data-el="headline"
      style={{
        margin: 0,
        maxWidth: maxWidth ?? 900,
        fontFamily: fontFamily.sans,
        fontSize: scale.size,
        lineHeight: scale.lineHeight,
        letterSpacing: scale.tracking,
        fontWeight: scale.weight,
        color: colors.ink,
      }}
    >
      {children}
    </h1>
  );
}

export function Subhead({ colors, maxWidth, children }: ThemeProps & { maxWidth?: number; children: string }) {
  return (
    <p
      data-el="subhead"
      style={{
        margin: 0,
        maxWidth: maxWidth ?? 760,
        fontFamily: fontFamily.sans,
        fontSize: type.subhead.size,
        lineHeight: type.subhead.lineHeight,
        fontWeight: type.subhead.weight,
        color: colors.inkMuted,
      }}
    >
      {children}
    </p>
  );
}

export function Body({ colors, maxWidth, children }: ThemeProps & { maxWidth?: number; children: string }) {
  return (
    <p
      data-el="body"
      style={{
        margin: 0,
        maxWidth: maxWidth ?? 780,
        fontFamily: fontFamily.sans,
        fontSize: type.body.size,
        lineHeight: type.body.lineHeight,
        fontWeight: type.body.weight,
        color: colors.inkMuted,
      }}
    >
      {children}
    </p>
  );
}

// ── Content boxes ─────────────────────────────────────────────────────────

/** The one card style used everywhere a boxed surface is needed — consistent radius/padding/border across callouts, insight boxes, and list items. */
function cardStyle(colors: ColorTokens, opts: { emphasis?: boolean } = {}): React.CSSProperties {
  return {
    borderRadius: radius.md,
    border: `1px solid ${opts.emphasis ? colors.accent + "55" : colors.border}`,
    background: opts.emphasis ? colors.accentMuted : colors.surface,
    padding: `${space[4]}px ${space[5]}px`,
  };
}

export function Callout({ colors, children }: ThemeProps & { children: string }) {
  return (
    <div
      data-el="callout"
      style={{
        ...cardStyle(colors, { emphasis: true }),
        display: "flex",
        gap: space[3],
        alignItems: "flex-start",
        maxWidth: 780,
      }}
    >
      <div style={{ width: 4, alignSelf: "stretch", borderRadius: radius.full, background: colors.accent, flexShrink: 0 }} />
      <span
        style={{
          fontFamily: fontFamily.sans,
          fontSize: 24,
          lineHeight: 1.35,
          fontWeight: 600,
          color: colors.ink,
        }}
      >
        {children}
      </span>
    </div>
  );
}

export function BulletList({ colors, items }: ThemeProps & { items: string[] }) {
  return (
    <div data-el="bullets" style={{ display: "flex", flexDirection: "column", gap: space[3], maxWidth: 820 }}>
      {items.map((item, i) => (
        <div
          key={i}
          data-el="bullet-item"
          style={{
            ...cardStyle(colors),
            display: "flex",
            alignItems: "flex-start",
            gap: space[4],
          }}
        >
          <div
            style={{
              flexShrink: 0,
              width: 30,
              height: 30,
              borderRadius: radius.sm - 2,
              background: colors.surfaceMuted,
              border: `1px solid ${colors.border}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontFamily: fontFamily.numeric,
              fontSize: 15,
              fontWeight: 700,
              color: colors.inkMuted,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {i + 1}
          </div>
          <span
            style={{
              fontFamily: fontFamily.sans,
              fontSize: 25,
              lineHeight: 1.35,
              fontWeight: 550,
              color: colors.ink,
              paddingTop: 3,
            }}
          >
            {item}
          </span>
        </div>
      ))}
    </div>
  );
}

export function StatDisplay({
  colors,
  value,
  size = "large",
}: ThemeProps & { value: string; size?: "large" | "inline" }) {
  const scale = size === "large" ? type.display : type.numberInline;
  return (
    <div
      data-el="stat"
      style={{
        fontFamily: fontFamily.numeric,
        fontVariantNumeric: "tabular-nums",
        fontSize: scale.size,
        lineHeight: scale.lineHeight,
        letterSpacing: scale.tracking,
        fontWeight: scale.weight,
        color: colors.accent,
      }}
    >
      {value}
    </div>
  );
}

export function Quote({ colors, children }: ThemeProps & { children: string }) {
  return (
    <blockquote
      data-el="quote"
      style={{
        margin: 0,
        maxWidth: 800,
        paddingLeft: space[5],
        borderLeft: `4px solid ${colors.accent}`,
        fontFamily: fontFamily.sans,
        fontSize: type.bodyLarge.size,
        lineHeight: type.bodyLarge.lineHeight,
        fontWeight: type.bodyLarge.weight,
        color: colors.ink,
      }}
    >
      {children}
    </blockquote>
  );
}

export function Divider({ colors }: ThemeProps) {
  return <div style={{ height: 1, background: colors.border, width: "100%" }} />;
}
