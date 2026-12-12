import type { Article } from "./types";

export function articleTime(a: Pick<Article, "date" | "publishedAt">) {
  const d = a.publishedAt || a.date || "";
  if (!/\b20\d{2}/.test(d)) return 0;
  // Treat date-only notices consistently on the server and in all visitor time zones.
  return Date.parse(/^\w+ \d{1,2}, \d{4}$/.test(d) ? d + " UTC" : d) || 0;
}

export function canonicalUrl(value: string) {
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.hostname === "news.google.com" || u.pathname === "/") return "";
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid)/i.test(k)) u.searchParams.delete(k);
    return u.href.replace(/\/$/, "");
  } catch { return ""; }
}

function tokens(title: string) {
  return new Set((title.toLowerCase().match(/[\p{L}\d]+/gu) ?? [])
    .filter(w => !/^(a|an|the|for|on|of|in|to|at|as|and|after|with|by|from|says|new|is|s)$/.test(w)));
}

function sameEvent(a: Set<string>, b: Set<string>) {
  const shared = [...a].filter(w => b.has(w)).length;
  if (shared === a.size && shared === b.size) return shared >= 3;
  if (shared < 5 || shared < .8 * Math.max(a.size, b.size)) return false;
  return ![...a, ...b].some(w => /\d/.test(w) && !(a.has(w) && b.has(w)));
}

export function selectTopStories(articles: readonly Article[], now = Date.now()) {
  const seen = new Set<string>();
  const ranked = articles.flatMap(article => {
    const time = articleTime(article);
    const age = (now - time) / 3600000;
    const url = canonicalUrl(article.sourceUrl);
    if (!time || age < 0 || age > 72 || !url || article.aiGenerated || article.discoveryMethod === "ai") return [];
    if (/^(?:here.s (?:the latest|what (?:we|you) know)|live updates|breaking news)[.! ]*$/i.test(article.headline)) return [];
    const publisher = new URL(url).hostname.replace(/^www\./, "").replace(/^bbc\.co\.uk$/, "bbc.com");
    const relevant = /\b(sanctions?|ofac|export controls?|asset freeze|tariffs?|designations?|enforcement|entity list|interest rates?|general license)\b/i.test(article.headline);
    const focus = article.section === "regions" ? 0 : article.section === "economics" ? 6 : 18;
    const score = 72 - age + focus + (article.impact === "high" ? 24 : article.impact === "low" ? -12 : 0) + (relevant ? 22 : 0);
    return [{article, time, publisher, score, url, words: tokens(article.headline)}];
  }).sort((a,b) => b.score - a.score || b.time - a.time);
  type Story = typeof ranked[number] & { others: Map<string, Article> };
  const groups: Story[] = [];
  for (const row of ranked) {
    if (seen.has(row.url)) continue;
    seen.add(row.url);
    const match = groups.find(g => sameEvent(g.words, row.words));
    if (!match) groups.push({...row, others: new Map()});
    else if (row.publisher !== match.publisher && !match.others.has(row.publisher)) match.others.set(row.publisher, row.article);
  }
  const weight = (g: Story) => g.score + Math.min(3, g.others.size) * 10;
  groups.sort((a,b) => weight(b) - weight(a));
  const counts = new Map<string, number>();
  const selected: Story[] = [], reserve: Story[] = [];
  for (const g of groups) {
    const n = counts.get(g.publisher) ?? 0;
    (n < 3 ? selected : reserve).push(g);
    counts.set(g.publisher, n + 1);
  }
  return [...selected, ...reserve].slice(0,12).map(g => ({
    ...g.article, relatedSources: [...g.others.values()].slice(0,3).map(({source,sourceUrl}) => ({source,sourceUrl})),
  }));
}
