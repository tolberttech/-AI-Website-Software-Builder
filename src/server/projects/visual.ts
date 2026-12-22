import { parse, serializeOuter, type DefaultTreeAdapterTypes as T } from "parse5";
import postcss from "postcss";
import { z } from "zod";
import { hostId } from "@/lib/crypto";
import { ApiError } from "../errors";
import { attr, elements } from "./validate";

export const OVERRIDES = "css/visual-edits.css";
const MEDIA = { desktop: null, tablet: "(max-width: 1024px)", mobile: "(max-width: 640px)" } as const;
const PROPS = ["color", "background-color", "background-image", "font-size", "font-weight", "font-family", "text-align", "line-height", "letter-spacing", "width", "max-width", "height", "min-height",
  "padding", "padding-top", "padding-bottom", "padding-left", "padding-right", "margin", "margin-top", "margin-bottom", "margin-left", "margin-right", "border-radius", "border", "display", "flex-direction",
  "justify-content", "align-items", "gap", "grid-template-columns", "object-fit", "opacity", "box-shadow"] as const;

const url = z.string().max(2000).refine((v) => !/^\s*(javascript|data|vbscript):/i.test(v), "Unsupported link");
export const VisualOp = z.discriminatedUnion("op", [
  z.object({ op: z.literal("text"), index: z.number().int(), text: z.string().max(5000) }),
  z.object({ op: z.literal("attrs"), index: z.number().int(), attrs: z.object({ href: url, src: url, alt: z.string().max(500), title: z.string().max(500) }).partial() }),
  z.object({ op: z.literal("style"), index: z.number().int(), device: z.enum(["desktop", "tablet", "mobile"]), styles: z.partialRecord(z.enum(PROPS), z.string().max(300).regex(/^[^;{}<>\\]*$/)) }),
  z.object({ op: z.literal("delete"), index: z.number().int() }),
  z.object({ op: z.literal("duplicate"), index: z.number().int() }),
  z.object({ op: z.literal("move"), index: z.number().int(), direction: z.enum(["up", "down"]) }),
  z.object({ op: z.literal("insert"), index: z.number().int(), html: z.string().max(20000) }),
]);
export type VisualOp = z.infer<typeof VisualOp>;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s: string) => esc(s).replace(/"/g, "&quot;");
const numbered = (html: string) => [...elements(parse(html, { sourceCodeLocationInfo: true }))];

/** Adds `data-aib-i="n"` to each element that exists in the source, so clicks map back to it. */
export function annotate(html: string): string {
  let out = "", last = 0;
  const pts = numbered(html).map((el, i) => ({ i, at: el.sourceCodeLocation?.startTag ?? el.sourceCodeLocation })).filter((p) => p.at)
    .map((p) => ({ i: p.i, pos: p.at!.startOffset + 1 + (/^[^\s/>]+/.exec(html.slice(p.at!.startOffset + 1))?.[0].length ?? 0) })).sort((a, b) => a.pos - b.pos);
  for (const p of pts) { out += html.slice(last, p.pos) + ` data-aib-i="${p.i}"`; last = p.pos; }
  return out + html.slice(last);
}

function setAttrs(html: string, el: T.Element, values: Record<string, string>) {
  const loc = el.sourceCodeLocation!, tag = loc.startTag ?? loc;
  let src = html.slice(tag.startOffset, tag.endOffset);
  const edits = Object.entries(values).map(([k, v]) => {
    const at = loc.attrs?.[k];
    return at ? { from: at.startOffset - tag.startOffset, to: at.endOffset - tag.startOffset, text: `${k}="${escAttr(v)}"` }
      : { from: 1 + el.tagName.length, to: 1 + el.tagName.length, text: ` ${k}="${escAttr(v)}"` };
  }).sort((a, b) => b.from - a.from);
  for (const e of edits) src = src.slice(0, e.from) + e.text + src.slice(e.to);
  return html.slice(0, tag.startOffset) + src + html.slice(tag.endOffset);
}

function setStyles(css: string, id: string, device: keyof typeof MEDIA, styles: Record<string, string | undefined>) {
  const root = postcss.parse(css);
  // Fixed order (desktop, tablet, mobile), so narrower rules win.
  let scope: postcss.Container = root;
  const media = MEDIA[device];
  if (media) {
    const find = (m: string) => root.nodes.find((n): n is postcss.AtRule => n.type === "atrule" && n.params === m);
    let at = find(media);
    if (!at) {
      at = postcss.atRule({ name: "media", params: media, nodes: [] });
      const mobile = device === "tablet" ? find(MEDIA.mobile) : undefined;
      if (mobile) root.insertBefore(mobile, at); else root.append(at);
    }
    scope = at;
  }
  const selector = `[data-aib="${id}"]`;
  let rule = scope.nodes!.find((n): n is postcss.Rule => n.type === "rule" && n.selector === selector);
  if (!rule) {
    rule = postcss.rule({ selector });
    const firstMedia = scope === root ? root.nodes.find((n) => n.type === "atrule") : undefined;
    if (firstMedia) root.insertBefore(firstMedia, rule); else scope.append(rule);
  }
  for (const [prop, value] of Object.entries(styles)) {
    rule.walkDecls(prop, (d) => { d.remove(); });
    if (value?.trim()) rule.append({ prop, value: value.trim(), important: true });
  }
  if (!rule.nodes.length) rule.remove();
  return root.toString().trim() + "\n";
}

/** Applies one edit to the HTML source by offset, leaving the rest of the file untouched. */
export function applyVisual(path: string, html: string, css: string, op: VisualOp): { html: string; css: string } {
  const el = numbered(html)[op.index];
  const loc = el?.sourceCodeLocation;
  if (!el || !loc) throw new ApiError(400, "That element is no longer on the page. Reload the preview.");
  if (["html", "head", "body"].includes(el.tagName) && !["style"].includes(op.op)) throw new ApiError(400, "Select something inside the page");
  switch (op.op) {
    case "text": {
      if (!loc.startTag || !loc.endTag) throw new ApiError(400, "This element has no text to edit");
      if (["script", "style"].includes(el.tagName) || el.childNodes.some((c) => "tagName" in c && c.tagName !== "br")) throw new ApiError(400, "Select the innermost text to edit it");
      return { html: html.slice(0, loc.startTag.endOffset) + esc(op.text).replace(/\n/g, "<br>") + html.slice(loc.endTag.startOffset), css };
    }
    case "attrs": return { html: setAttrs(html, el, op.attrs as Record<string, string>), css };
    case "style": {
      const old = attr(el, "data-aib"), shared = !!old && numbered(html).filter((x) => attr(x, "data-aib") === old).length > 1;
      const id = old && !shared ? old : `e${hostId(8)}`;
      let next = id === old ? html : setAttrs(html, el, { "data-aib": id });
      // A duplicated element keeps its look, but from now on is styled on its own.
      if (shared) { const root = postcss.parse(css); root.walkRules((r) => { if (r.selector === `[data-aib="${old}"]`) r.cloneAfter({ selector: `[data-aib="${id}"]` }); }); css = root.toString(); }
      if (!next.includes(OVERRIDES)) {
        const link = `<link rel="stylesheet" href="${"../".repeat(path.split("/").length - 1)}${OVERRIDES}">\n`;
        const at = next.search(/<\/head\s*>/i);
        next = at >= 0 ? next.slice(0, at) + link + next.slice(at) : link + next;
      }
      return { html: next, css: setStyles(css, id, op.device, op.styles) };
    }
    case "delete": return { html: html.slice(0, loc.startOffset) + html.slice(loc.endOffset).replace(/^[ \t]*\n/, ""), css };
    case "duplicate": {
      const copy = html.slice(loc.startOffset, loc.endOffset).replace(/\sid="[^"]*"/g, "");
      return { html: html.slice(0, loc.endOffset) + "\n" + copy + html.slice(loc.endOffset), css };
    }
    case "move": {
      const sib = el.parentNode!.childNodes.filter((c): c is T.Element => "tagName" in c && !!c.sourceCodeLocation);
      const other = sib[sib.indexOf(el) + (op.direction === "up" ? -1 : 1)]?.sourceCodeLocation;
      if (!other) throw new ApiError(400, `This is already the ${op.direction === "up" ? "first" : "last"} item here`);
      const [a, b] = other.startOffset < loc.startOffset ? [other, loc] : [loc, other];
      return { html: html.slice(0, a.startOffset) + html.slice(b.startOffset, b.endOffset) + html.slice(a.endOffset, b.startOffset) + html.slice(a.startOffset, a.endOffset) + html.slice(b.endOffset), css };
    }
    case "insert": return { html: html.slice(0, loc.endOffset) + "\n" + op.html.trim() + html.slice(loc.endOffset), css };
  }
}

/** Short HTML of an element, given to the AI when a user points at it. */
export function describe(html: string, index: number) {
  const el = numbered(html)[index];
  return el ? serializeOuter(el).slice(0, 1500) : null;
}
