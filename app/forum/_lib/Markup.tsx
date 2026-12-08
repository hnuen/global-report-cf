"use client";
/**
 * Renders a post's text from the parsed tree as React elements. Nothing is
 * inserted as raw HTML; links open in a new tab and are marked as member
 * content (rel="nofollow ugc").
 */
import Link from "next/link";
import { Fragment, useMemo, type ReactNode } from "react";
import { parseMarkup, type Block, type Inline } from "@/src/lib/forum-markup";

function inline(nodes: Inline[], key: string): ReactNode[] {
  return nodes.map((n, i) => {
    const k = `${key}.${i}`;
    switch (n.t) {
      case "text": return <Fragment key={k}>{n.v}</Fragment>;
      case "br": return <br key={k} />;
      case "b": return <strong key={k}>{inline(n.c, k)}</strong>;
      case "i": return <em key={k}>{inline(n.c, k)}</em>;
      case "code": return <code key={k}>{n.v}</code>;
      case "link": return <a key={k} href={n.href} target="_blank" rel="nofollow ugc noopener noreferrer">{inline(n.c, k)}</a>;
      case "mention": return <Link key={k} className="fm-mention" href={`/forum/u/${encodeURIComponent(n.handle)}`}>@{n.handle}</Link>;
      default: return null;
    }
  });
}

function blocks(list: Block[], key: string): ReactNode[] {
  return list.map((b, i) => {
    const k = `${key}.${i}`;
    switch (b.t) {
      case "p": return <p key={k}>{inline(b.c, k)}</p>;
      case "quote": return <blockquote key={k}>{blocks(b.c, k)}</blockquote>;
      case "ul": return <ul key={k}>{b.items.map((item, j) => <li key={j}>{inline(item, `${k}.${j}`)}</li>)}</ul>;
      case "ol": return <ol key={k} start={b.start}>{b.items.map((item, j) => <li key={j}>{inline(item, `${k}.${j}`)}</li>)}</ol>;
      case "pre": return <pre key={k}>{b.v}</pre>;
      default: return null;
    }
  });
}

export default function Markup({ text }: { text: string }) {
  const tree = useMemo(() => parseMarkup(text), [text]);
  return <div className="fm-md">{blocks(tree, "b")}</div>;
}
