/**
 * Forum post formatting: a small Markdown subset parsed into a tree. The
 * browser renders the tree as React elements (never as an HTML string), so
 * nothing a member types can run as script. Pure, so the server uses the same
 * parser to count links and find @mentions, and tests can cover it.
 *
 * Supported: paragraphs and line breaks, **bold**, *italic*, `code`,
 * ``` code blocks ```, > quotes, - lists, 1. lists, [text](https://…) links,
 * bare https:// links and @handle mentions.
 */

export type Inline =
  | { t: "text"; v: string }
  | { t: "br" }
  | { t: "b"; c: Inline[] }
  | { t: "i"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "link"; href: string; c: Inline[] }
  | { t: "mention"; handle: string };

export type Block =
  | { t: "p"; c: Inline[] }
  | { t: "quote"; c: Block[] }
  | { t: "ul"; items: Inline[][] }
  | { t: "ol"; start: number; items: Inline[][] }
  | { t: "pre"; v: string };

/** A forum name: 3–24 letters, digits, dots, dashes or underscores; starts with a letter or digit. */
export const HANDLE_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{1,22}[A-Za-z0-9_]$/;
const MENTION_AT = /^@([A-Za-z0-9][A-Za-z0-9_.-]{1,22}[A-Za-z0-9_])/;
const LINK_MD = /^\[([^\]\n]{1,300})\]\((https?:\/\/[^\s()<>]{1,2000})\)/i;
const BARE_URL = /^https?:\/\/[^\s<>"'`]{1,2000}/i;
const BLOCK_START = /^\s*(```|>|[-*•]\s+|\d{1,3}[.)]\s+)/;
const MAX_DEPTH = 3;

/** Drop punctuation that ends a sentence rather than the link: "see https://x.gov/a." */
function trimUrl(url: string): string {
  let out = url;
  for (;;) {
    const last = out[out.length - 1];
    if (/[.,;:!?'"*_]/.test(last)) { out = out.slice(0, -1); continue; }
    if (last === ")" && (out.match(/\(/g)?.length ?? 0) < (out.match(/\)/g)?.length ?? 0)) { out = out.slice(0, -1); continue; }
    if (last === "]" || last === "}") { out = out.slice(0, -1); continue; }
    return out;
  }
}

function pushText(out: Inline[], v: string) {
  const last = out[out.length - 1];
  if (last && last.t === "text") last.v += v;
  else out.push({ t: "text", v });
}

interface InlineOptions { depth: number; links: boolean }

export function parseInline(src: string, options: InlineOptions = { depth: 0, links: true }): Inline[] {
  const out: Inline[] = [];
  let text = "";
  const flush = () => { if (text) { pushText(out, text); text = ""; } };
  const nested = (s: string, links = options.links) => parseInline(s, { depth: options.depth + 1, links });
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    const prev = i > 0 ? src[i - 1] : "";
    if (ch === "\n") { flush(); out.push({ t: "br" }); i++; continue; }
    if (ch === "`") {
      const end = src.indexOf("`", i + 1);
      if (end > i + 1 && !src.slice(i + 1, end).includes("\n")) {
        flush(); out.push({ t: "code", v: src.slice(i + 1, end) }); i = end + 1; continue;
      }
    }
    if (ch === "*" && src[i + 1] === "*" && options.depth < MAX_DEPTH) {
      const end = src.indexOf("**", i + 2);
      if (end > i + 2 && !/\s/.test(src[i + 2]) && !/\s/.test(src[end - 1])) {
        flush(); out.push({ t: "b", c: nested(src.slice(i + 2, end)) }); i = end + 2; continue;
      }
    }
    if (ch === "*" && src[i + 1] !== "*" && src[i + 1] && !/\s/.test(src[i + 1]) && options.depth < MAX_DEPTH && !/[A-Za-z0-9]/.test(prev)) {
      let end = src.indexOf("*", i + 1);
      while (end > 0 && src[end + 1] === "*") end = src.indexOf("*", end + 2);
      if (end > i + 1 && !/\s/.test(src[end - 1]) && !src.slice(i + 1, end).includes("\n")) {
        flush(); out.push({ t: "i", c: nested(src.slice(i + 1, end)) }); i = end + 1; continue;
      }
    }
    if (ch === "[" && options.links) {
      const m = LINK_MD.exec(src.slice(i));
      if (m) {
        flush(); out.push({ t: "link", href: m[2], c: nested(m[1], false) }); i += m[0].length; continue;
      }
    }
    if ((ch === "h" || ch === "H") && options.links && (i === 0 || /[\s(\[>]/.test(prev))) {
      const m = BARE_URL.exec(src.slice(i));
      if (m) {
        const url = trimUrl(m[0]);
        if (/^https?:\/\/[^/\s]+\.[^/\s]+/i.test(url)) {
          flush(); out.push({ t: "link", href: url, c: [{ t: "text", v: url }] }); i += url.length; continue;
        }
      }
    }
    if (ch === "@" && options.links && (i === 0 || !/[A-Za-z0-9_@/.]/.test(prev))) {
      const m = MENTION_AT.exec(src.slice(i));
      if (m) { flush(); out.push({ t: "mention", handle: m[1] }); i += m[0].length; continue; }
    }
    text += ch;
    i++;
  }
  flush();
  return out;
}

function parseBlocks(lines: string[], depth: number): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (/^\s*```/.test(line)) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) { body.push(lines[i]); i++; }
      i++;
      blocks.push({ t: "pre", v: body.join("\n") });
      continue;
    }
    if (/^\s*>/.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) { inner.push(lines[i].replace(/^\s*> ?/, "")); i++; }
      blocks.push(depth < 2 ? { t: "quote", c: parseBlocks(inner, depth + 1) } : { t: "p", c: parseInline(inner.join("\n")) });
      continue;
    }
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: Inline[][] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) { items.push(parseInline(lines[i].replace(/^\s*[-*•]\s+/, ""))); i++; }
      blocks.push({ t: "ul", items });
      continue;
    }
    const ordered = /^\s*(\d{1,3})[.)]\s+/.exec(line);
    if (ordered) {
      const items: Inline[][] = [];
      while (i < lines.length && /^\s*\d{1,3}[.)]\s+/.test(lines[i])) { items.push(parseInline(lines[i].replace(/^\s*\d{1,3}[.)]\s+/, ""))); i++; }
      blocks.push({ t: "ol", start: Number(ordered[1]), items });
      continue;
    }
    const para: string[] = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !BLOCK_START.test(lines[i])) { para.push(lines[i]); i++; }
    blocks.push({ t: "p", c: parseInline(para.join("\n")) });
  }
  return blocks;
}

export function parseMarkup(input: string): Block[] {
  return parseBlocks(String(input ?? "").replace(/\r\n?/g, "\n").split("\n"), 0);
}

// ── Walking the tree ─────────────────────────────────────────────────────────

function eachInline(blocks: Block[], fn: (node: Inline, inQuote: boolean) => void, inQuote = false) {
  const visit = (nodes: Inline[]) => {
    for (const node of nodes) {
      fn(node, inQuote);
      if (node.t === "b" || node.t === "i" || node.t === "link") visit(node.c);
    }
  };
  for (const block of blocks) {
    if (block.t === "p") visit(block.c);
    else if (block.t === "quote") eachInline(block.c, fn, true);
    else if (block.t === "ul" || block.t === "ol") block.items.forEach(visit);
  }
}

/** Every link target in the text (including those inside quotes). */
export function linksIn(text: string): string[] {
  const links: string[] = [];
  eachInline(parseMarkup(text), node => { if (node.t === "link") links.push(node.href); });
  return links;
}

/** Lower-cased @handles mentioned outside quotes, without duplicates. */
export function mentionsIn(text: string, max = 10): string[] {
  const seen = new Set<string>();
  eachInline(parseMarkup(text), (node, inQuote) => {
    if (node.t === "mention" && !inQuote && seen.size < max) seen.add(node.handle.toLowerCase());
  });
  return [...seen];
}

/** One-line plain text for previews and notifications; quotes are left out. */
export function plainText(text: string, max = 200): string {
  const parts: string[] = [];
  const inline = (nodes: Inline[]) => {
    for (const node of nodes) {
      if (node.t === "text" || node.t === "code") parts.push(node.v);
      else if (node.t === "br") parts.push(" ");
      else if (node.t === "mention") parts.push(`@${node.handle}`);
      else inline(node.c);
    }
  };
  for (const block of parseMarkup(text)) {
    if (block.t === "p") inline(block.c);
    else if (block.t === "pre") parts.push(block.v);
    else if (block.t === "ul" || block.t === "ol") block.items.forEach(item => { inline(item); parts.push(" "); });
    parts.push(" ");
  }
  const flat = parts.join("").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}
