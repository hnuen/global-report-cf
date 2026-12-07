import type { ScoredArticle } from "./alert-scorer";
import { articleMatchesPrograms } from "./alert-programs.ts";

/**
 * Who published an alert, at two levels:
 *   group  — "Treasury, OFAC & FinCEN", "Public news outlets", ...
 *   source — "FinCEN", "Reuters", ... (groups with one publisher have none)
 *
 * A saved selection may hold group keys (the whole group, including sources
 * added later) and/or individual source keys. Selections saved before the
 * individual sources existed hold group keys only, so they keep their meaning.
 *
 * Pure module: used by the admin console and subscribe form (client) and the
 * notifiers (server).
 */

export interface AlertSource { key: string; label: string }
export interface AlertSourceGroupInfo {
  key: string;
  label: string;
  /** Government groups are on by default for subscribers; public news is opt-in. */
  government: boolean;
  /** Individual publishers; empty when the group is a single publisher. */
  sources: readonly AlertSource[];
}

export const ALERT_SOURCE_GROUPS = [
  { key: "treasury", label: "Treasury, OFAC & FinCEN", government: true, sources: [
    { key: "ofac", label: "OFAC & Treasury" },
    { key: "fincen", label: "FinCEN" },
  ] },
  { key: "dhs", label: "DHS & UFLPA", government: true, sources: [] },
  { key: "commerce", label: "Commerce & BIS", government: true, sources: [] },
  { key: "state-defense", label: "State & Defense", government: true, sources: [
    { key: "state", label: "State Department" },
    { key: "defense", label: "War / Defense Department" },
  ] },
  { key: "financial", label: "Federal Reserve & OCC", government: true, sources: [
    { key: "fed", label: "Federal Reserve" },
    { key: "occ", label: "OCC" },
  ] },
  { key: "executive-legislative", label: "White House, Congress & USA.gov", government: true, sources: [] },
  { key: "other-us-government", label: "Other U.S. agencies", government: true, sources: [] },
  { key: "foreign-government", label: "UK, EU, UN & other governments", government: true, sources: [
    { key: "uk", label: "UK (OFSI, HM Treasury)" },
    { key: "eu", label: "European Union" },
    { key: "un", label: "United Nations" },
    { key: "other-government", label: "Other governments" },
  ] },
  { key: "media", label: "Public news outlets", government: false, sources: [
    { key: "reuters", label: "Reuters" },
    { key: "ap", label: "AP" },
    { key: "bloomberg", label: "Bloomberg" },
    { key: "ft", label: "Financial Times" },
    { key: "wsj", label: "Wall Street Journal" },
    { key: "nyt", label: "New York Times" },
    { key: "bbc", label: "BBC" },
    { key: "cnn", label: "CNN" },
    { key: "npr", label: "NPR" },
    { key: "aljazeera", label: "Al Jazeera" },
    { key: "other-media", label: "Other outlets" },
  ] },
] as const satisfies readonly AlertSourceGroupInfo[];

export type AlertSourceGroup = typeof ALERT_SOURCE_GROUPS[number]["key"];

/** Keys saved before this taxonomy, mapped to what they covered then. */
const LEGACY_SOURCE_KEYS: Record<string, string[]> = {
  // Used to hold UK/EU/UN plus every U.S. .gov host without its own group.
  "international-government": ["foreign-government", "other-us-government"],
};

const GROUPS: readonly AlertSourceGroupInfo[] = ALERT_SOURCE_GROUPS;
export const ALL_SOURCE_GROUPS: string[] = GROUPS.map(group => group.key);
export const DEFAULT_SUBSCRIBER_SOURCE_GROUPS: string[] = GROUPS.filter(group => group.government).map(group => group.key);

/** The smallest switchable units: a group's sources, or the group itself when it has none. */
export const unitsOfGroup = (group: AlertSourceGroupInfo): string[] => group.sources.length ? group.sources.map(s => s.key) : [group.key];
export const ALL_SOURCE_UNITS: string[] = GROUPS.flatMap(unitsOfGroup);

const GROUP_OF_UNIT = new Map<string, string>(GROUPS.flatMap(group => unitsOfGroup(group).map(unit => [unit, group.key] as [string, string])));
const KNOWN_KEYS = new Set<string>([...ALL_SOURCE_GROUPS, ...ALL_SOURCE_UNITS, ...Object.keys(LEGACY_SOURCE_KEYS)]);

/** Keep recognised group, source and legacy keys (deduped, input order). */
export function validateSourceGroups(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.filter((item): item is string => typeof item === "string" && KNOWN_KEYS.has(item))));
}

function expandLegacy(keys: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const key of keys) for (const k of LEGACY_SOURCE_KEYS[key] ?? [key]) out.add(k);
  return out;
}

/** The units switched on by a saved selection (empty/null = `fallback`). */
export function sourceUnitsFor(selection: readonly string[] | null | undefined, fallback: readonly string[] = DEFAULT_SUBSCRIBER_SOURCE_GROUPS): string[] {
  const keys = expandLegacy(selection?.length ? selection : fallback);
  return GROUPS.flatMap(group => keys.has(group.key) ? unitsOfGroup(group) : unitsOfGroup(group).filter(unit => keys.has(unit)));
}

/** Turn a list of units back into the shortest selection: whole groups where every unit is on. */
export function compactSourceSelection(units: readonly string[]): string[] {
  const on = new Set(units);
  return GROUPS.flatMap(group => {
    const groupUnits = unitsOfGroup(group);
    if (groupUnits.every(unit => on.has(unit))) return [group.key];
    return groupUnits.filter(unit => on.has(unit));
  });
}

// ── Classifying an article's publisher ───────────────────────────────────────

const hostOf = (url?: string): string => {
  try { return new URL(url ?? "").hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; }
};
const onDomain = (host: string, ...domains: string[]) => domains.some(d => host === d || host.endsWith(`.${d}`));

const MEDIA_OUTLETS: { key: string; domains: string[]; name: RegExp }[] = [
  { key: "reuters",   domains: ["reuters.com"],                    name: /^Reuters\b/i },
  { key: "ap",        domains: ["apnews.com", "ap.org"],           name: /^(?:AP News|AP|Associated Press)\b/i },
  { key: "bloomberg", domains: ["bloomberg.com"],                  name: /^Bloomberg\b/i },
  { key: "ft",        domains: ["ft.com"],                         name: /^(?:Financial Times|FT)\b/i },
  { key: "wsj",       domains: ["wsj.com"],                        name: /^(?:The )?(?:Wall Street Journal|WSJ)\b/i },
  { key: "nyt",       domains: ["nytimes.com"],                    name: /^(?:The )?New York Times\b/i },
  { key: "bbc",       domains: ["bbc.co.uk", "bbc.com"],           name: /^BBC\b/i },
  { key: "cnn",       domains: ["cnn.com"],                        name: /^CNN\b/i },
  { key: "npr",       domains: ["npr.org"],                        name: /^NPR\b/i },
  { key: "aljazeera", domains: ["aljazeera.com", "aljazeera.net"], name: /^Al Jazeera\b/i },
];

/** Federal Register documents are filed by the agency named in the feed. */
function federalRegisterSource(sourceName: string): string {
  if (/\b(?:OFAC|Foreign Assets|Treasury)\b/i.test(sourceName)) return "ofac";
  if (/\bFinCEN\b/i.test(sourceName)) return "fincen";
  if (/\b(?:BIS|Industry and Security|Export)\b/i.test(sourceName)) return "commerce";
  if (/\b(?:DHS|Homeland|UFLPA)\b/i.test(sourceName)) return "dhs";
  if (/\bState\b/i.test(sourceName)) return "state";
  return "other-us-government";
}

const isForeignGovernmentHost = (host: string) =>
  /\.gov\.[a-z]{2}$/.test(host) || /\.(?:gc\.ca|go\.jp|gouv\.fr|admin\.ch|bund\.de|government\.nl)$/.test(host) ||
  host.endsWith(".int") || onDomain(host, "canada.ca", "fatf-gafi.org");

function mediaOutlet(host: string, sourceName: string, headline: string): string {
  const byHost = MEDIA_OUTLETS.find(outlet => onDomain(host, ...outlet.domains));
  if (byHost) return byHost.key;
  // Google News links (news.google.com) name the outlet in the feed name
  // ("AP News — Sanctions & Finance") or the headline suffix (" - Reuters").
  const byName = MEDIA_OUTLETS.find(outlet => outlet.name.test(sourceName.trim()));
  if (byName) return byName.key;
  const suffix = headline.match(/\s[-–—|]\s*([^-–—|]{2,40})$/)?.[1]?.trim() ?? "";
  const bySuffix = suffix ? MEDIA_OUTLETS.find(outlet => outlet.name.test(suffix)) : undefined;
  return bySuffix?.key ?? "other-media";
}

type ArticleLike = { sourceUrl?: string; source?: string; headline?: string };

/**
 * The individual source of an article (or its group key when the group has
 * a single publisher). Classified by the publisher that receives the click:
 * a Reuters story that cites Treasury is still Reuters.
 */
export function alertSourceForArticle(article: ArticleLike): string {
  const host = hostOf(article.sourceUrl);
  const name = article.source ?? "";
  if (onDomain(host, "fincen.gov")) return "fincen";
  if (onDomain(host, "treasury.gov")) return "ofac";
  if (onDomain(host, "dhs.gov")) return "dhs";
  if (onDomain(host, "commerce.gov", "bis.gov", "bis.doc.gov")) return "commerce";
  if (onDomain(host, "state.gov")) return "state";
  if (onDomain(host, "war.gov", "defense.gov") || host.endsWith(".mil")) return "defense";
  if (onDomain(host, "federalreserve.gov")) return "fed";
  if (onDomain(host, "occ.gov", "occ.treas.gov")) return "occ";
  if (onDomain(host, "whitehouse.gov", "congress.gov", "usa.gov")) return "executive-legislative";
  if (onDomain(host, "federalregister.gov", "govinfo.gov")) return federalRegisterSource(name);
  if (host.endsWith(".gov")) return "other-us-government";
  if (onDomain(host, "gov.uk", "parliament.uk")) return "uk";
  if (onDomain(host, "europa.eu")) return "eu";
  if (onDomain(host, "un.org")) return "un";
  if (isForeignGovernmentHost(host)) return "other-government";
  return mediaOutlet(host, name, article.headline ?? "");
}

export function sourceGroupForArticle(article: ArticleLike): AlertSourceGroup {
  return (GROUP_OF_UNIT.get(alertSourceForArticle(article)) ?? "media") as AlertSourceGroup;
}

/** "Government sources", "All sources", or "6 of 25 sources" — for compact tables. */
export function describeSourceSelection(selection: readonly string[] | null | undefined, fallback: readonly string[] = DEFAULT_SUBSCRIBER_SOURCE_GROUPS): string {
  const units = sourceUnitsFor(selection, fallback);
  if (units.length === ALL_SOURCE_UNITS.length) return "All sources";
  const government = sourceUnitsFor(DEFAULT_SUBSCRIBER_SOURCE_GROUPS, []);
  if (units.length === government.length && government.every(unit => units.includes(unit))) return "Government sources";
  return `${units.length} of ${ALL_SOURCE_UNITS.length} sources`;
}

export function articlesForSubscriber(
  articles: ScoredArticle[],
  policy: { sections?: string[] | null; sourceGroups?: string[] | null; programs?: string[] | null; minAlertScore?: number | null },
): ScoredArticle[] {
  const sections = policy.sections?.length ? new Set(policy.sections) : null;
  // Media is opt-in. Subscribers without a saved source selection get every
  // government group but no media publisher.
  const sources = new Set(sourceUnitsFor(policy.sourceGroups));
  const programs = policy.programs?.length ? policy.programs : null;
  const minimum = Number.isFinite(policy.minAlertScore) ? Number(policy.minAlertScore) : 0;
  return articles.filter(item => {
    if (sections && !sections.has(item.article.section)) return false;
    if (item.score < minimum) return false;
    // Routing tests check channels and categories, not publishers or programs.
    if (item.test) return true;
    return sources.has(alertSourceForArticle(item.article)) && articleMatchesPrograms(item.article, programs);
  });
}
