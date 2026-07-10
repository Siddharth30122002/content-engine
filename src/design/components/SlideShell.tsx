import React from "react";
import { CANVAS, layout } from "../tokens.js";
import type { ColorTokens } from "../tokens.js";
import { BrandHeader, Footer, ProgressDots, type ThemeProps } from "./primitives.js";

/**
 * The one structural grid every slide uses: Header (brand + progress) →
 * Content (whatever the template supplies) → Footer (source note + CTA
 * tag). The brief is explicit that layout should "remain consistent across
 * every carousel" and components should never "move randomly" — this shell
 * is the enforcement mechanism. No slide template renders its own header or
 * footer; they only ever supply the middle zone.
 */
export interface SlideShellProps extends ThemeProps {
  brand: string;
  index: number;
  total: number;
  footerLeft: string;
  footerRight: string;
  /** Vertical alignment of the content zone — "center" for cover/quote/stat moments, "start" for scannable list-style content. */
  align?: "center" | "start";
  children: React.ReactNode;
}

export function SlideShell({
  colors,
  brand,
  index,
  total,
  footerLeft,
  footerRight,
  align = "start",
  children,
}: SlideShellProps) {
  return (
    <div
      id="slide"
      data-el="slide"
      style={{
        position: "relative",
        width: CANVAS.width,
        height: CANVAS.height,
        background: colors.bg,
        color: colors.ink,
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        paddingLeft: layout.marginX,
        paddingRight: layout.marginX,
        paddingTop: layout.marginTop,
        paddingBottom: layout.marginBottom,
        boxSizing: "border-box",
      }}
    >
      <header
        data-el="header"
        style={{
          height: layout.headerHeight,
          flexShrink: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: layout.headerToContentGap,
        }}
      >
        <BrandHeader colors={colors} brand={brand} />
        <ProgressDots colors={colors} total={total} index={index} />
      </header>

      <main
        data-el="content"
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          justifyContent: align === "center" ? "center" : "flex-start",
          gap: 36,
          minHeight: 0,
          marginBottom: layout.contentToFooterGap,
        }}
      >
        {children}
      </main>

      <footer data-el="footer-zone" style={{ flexShrink: 0, height: layout.footerHeight }}>
        <Footer colors={colors} left={footerLeft} right={footerRight} />
      </footer>
    </div>
  );
}

export type { ColorTokens };
