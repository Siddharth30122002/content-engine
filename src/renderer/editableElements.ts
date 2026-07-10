// ── Freeform element registry ─────────────────────────────────────────────────
//
// Every slide is rendered server-side by the design system (src/design/) as a
// full HTML document, then screenshotted by Playwright. After that render we
// snapshot the on-screen box of each meaningful element (headline, body,
// bullets, stat, ...) so the dashboard editor can let a user drag/resize/
// delete/retext them like layers on a canvas. Saving re-renders the same
// document, then reparents/repositions the edited elements onto #slide as
// absolutely-positioned boxes matching the saved geometry, then re-screenshots.
//
// Selectors below target the `data-el="..."` attributes set by the design
// system's primitive components (src/design/components/primitives.tsx) —
// keep the two in sync when either changes.

export interface ElementDef {
  id: string;
  selector: string;
  /** Selector (within the element) holding the editable text, if different from the element itself. */
  childTextSelector?: string;
  kind: "text" | "shape";
  label: string;
  editableText: boolean;
  deletable: boolean;
}

export const FIXED_ELEMENT_DEFS: ElementDef[] = [
  { id: "brandMark",   selector: '[data-el="brand-mark"]',   kind: "shape", label: "Brand mark",     editableText: true,  deletable: true },
  { id: "brandText",   selector: '[data-el="brand-text"]',   kind: "text",  label: "Brand handle",   editableText: true,  deletable: true },
  { id: "progress",    selector: '[data-el="progress"]',     kind: "shape", label: "Progress dots",  editableText: false, deletable: true },
  { id: "eyebrow",     selector: '[data-el="eyebrow"]',      kind: "text",  label: "Eyebrow",        editableText: true,  deletable: true },
  { id: "headline",    selector: '[data-el="headline"]',     kind: "text",  label: "Headline",       editableText: true,  deletable: true },
  { id: "subhead",     selector: '[data-el="subhead"]',      kind: "text",  label: "Subhead",        editableText: true,  deletable: true },
  { id: "body",        selector: '[data-el="body"]',         kind: "text",  label: "Body text",      editableText: true,  deletable: true },
  { id: "quote",       selector: '[data-el="quote"]',        kind: "text",  label: "Quote",          editableText: true,  deletable: true },
  { id: "stat",        selector: '[data-el="stat"]',         kind: "text",  label: "Statistic",      editableText: true,  deletable: true },
  { id: "callout",     selector: '[data-el="callout"]', childTextSelector: "span", kind: "text", label: "Callout", editableText: true, deletable: true },
  { id: "footerLeft",  selector: '[data-el="footer-left"]',  kind: "text",  label: "Footer note",    editableText: true,  deletable: true },
  { id: "footerRight", selector: '[data-el="footer-right"]', kind: "text",  label: "Footer tag",     editableText: true,  deletable: true },
];

export interface ElementBox {
  id: string;
  kind: "text" | "shape";
  label: string;
  editableText: boolean;
  deletable: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zIndex: number;
  deleted: boolean;
  text?: string;
  fontSize?: number;
  color?: string;
  background?: string;
  fontWeight?: number;
  textAlign?: "left" | "center" | "right";
  lineHeight?: number;
  letterSpacing?: number;
  opacity?: number;
  borderRadius?: number;
}

export interface EditorSlideState {
  index: number;
  elements: ElementBox[];
}

export interface EditorState {
  slides: EditorSlideState[];
}

const defsLiteral = () => JSON.stringify(FIXED_ELEMENT_DEFS);

/** Browser-side script (returns ElementBox[]) run right after a slide document has loaded. */
export const captureElementsScript = `
(() => {
  const defs = ${defsLiteral()};
  const slide = document.querySelector("#slide");
  const slideRect = slide.getBoundingClientRect();
  const results = [];
  let z = 1;

  const boxFor = (el, def) => {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return null;
    const cs = getComputedStyle(el);
    const textEl = def.childTextSelector ? el.querySelector(def.childTextSelector) : el;
    return {
      id: def.id, kind: def.kind, label: def.label,
      editableText: def.editableText, deletable: def.deletable,
      x: rect.left - slideRect.left, y: rect.top - slideRect.top,
      width: rect.width, height: rect.height, rotation: 0,
      zIndex: z++, deleted: false,
      text: textEl ? (textEl.textContent || "").trim() : undefined,
      fontSize: Math.round(parseFloat(cs.fontSize)) || undefined,
      color: cs.color,
      background: cs.backgroundColor
    };
  };

  for (const def of defs) {
    const el = document.querySelector(def.selector);
    if (!el) continue;
    const box = boxFor(el, def);
    if (box) results.push(box);
  }

  const bulletItems = [...document.querySelectorAll('[data-el="bullet-item"]')];
  bulletItems.forEach((li, i) => {
    const rect = li.getBoundingClientRect();
    const cs = getComputedStyle(li);
    results.push({
      id: "bullet-" + i, kind: "text", label: "Bullet " + (i + 1),
      editableText: true, deletable: true,
      x: rect.left - slideRect.left, y: rect.top - slideRect.top,
      width: rect.width, height: rect.height, rotation: 0,
      zIndex: z++, deleted: false,
      text: (li.textContent || "").trim(),
      fontSize: Math.round(parseFloat(cs.fontSize)) || undefined,
      color: cs.color, background: cs.backgroundColor
    });
  });

  return results;
})()
`;

/** Browser-side script applying saved ElementBox[] overrides onto a freshly-loaded slide document. */
export const buildApplyOverridesScript = (elements: ElementBox[]) => `
(() => {
  const defs = ${defsLiteral()};
  const overrides = ${JSON.stringify(elements)};
  const slide = document.querySelector("#slide");

  const findEl = (id) => {
    if (id.startsWith("bullet-")) {
      const idx = Number.parseInt(id.slice(7), 10);
      return [...document.querySelectorAll('[data-el="bullet-item"]')][idx] ?? null;
    }
    // User-created elements (id "custom-...") don't exist in the render —
    // materialise a fresh div for them so the editor can add text/shape layers.
    if (id.startsWith("custom-")) {
      const div = document.createElement("div");
      div.style.fontFamily = "inherit";
      div.style.display = "flex";
      div.style.alignItems = "center";
      div.style.overflow = "hidden";
      slide.appendChild(div);
      return div;
    }
    const def = defs.find((d) => d.id === id);
    return def ? document.querySelector(def.selector) : null;
  };

  for (const ov of overrides) {
    const el = findEl(ov.id);
    if (!el) continue;

    if (ov.deleted) { el.style.display = "none"; continue; }

    // Reparent onto #slide so absolute positioning is always relative to the
    // same origin the geometry was captured against, regardless of original
    // container (header/content/footer all have their own positioning contexts).
    slide.appendChild(el);

    el.style.position = "absolute";
    el.style.left = ov.x + "px";
    el.style.top = ov.y + "px";
    el.style.width = ov.width + "px";
    el.style.height = ov.height + "px";
    el.style.margin = "0";
    el.style.maxWidth = "none";
    el.style.transform = ov.rotation ? "rotate(" + ov.rotation + "deg)" : "";
    el.style.zIndex = String(ov.zIndex ?? 5);
    if (ov.fontSize) el.style.fontSize = ov.fontSize + "px";
    if (ov.color) el.style.color = ov.color;
    if (ov.background) el.style.background = ov.background;
    if (ov.fontWeight) el.style.fontWeight = String(ov.fontWeight);
    if (ov.textAlign) { el.style.textAlign = ov.textAlign; el.style.justifyContent = ov.textAlign === "center" ? "center" : ov.textAlign === "right" ? "flex-end" : "flex-start"; }
    if (ov.lineHeight) el.style.lineHeight = String(ov.lineHeight);
    if (ov.letterSpacing !== undefined) el.style.letterSpacing = ov.letterSpacing + "px";
    if (ov.opacity !== undefined) el.style.opacity = String(ov.opacity);
    if (ov.borderRadius !== undefined) el.style.borderRadius = ov.borderRadius + "px";

    if (ov.text !== undefined && (ov.editableText || ov.id.startsWith("custom-"))) {
      const def = ov.id.startsWith("bullet-") || ov.id.startsWith("custom-") ? undefined : defs.find((d) => d.id === ov.id);
      const textTarget = def?.childTextSelector ? el.querySelector(def.childTextSelector) : el;
      if (textTarget) textTarget.textContent = ov.text;
    }
  }
})()
`;
