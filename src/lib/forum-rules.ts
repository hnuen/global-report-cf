/**
 * Forum rules that need no database: settings and their checks, trust levels,
 * ranking points, badges, text limits, forum names and word filters. Pure, so
 * the browser, the server and the tests share one copy.
 *
 * Numbers follow the community roadmap (December 2026) and are starting
 * values to tune after the beta; the trust thresholds are admin settings.
 */
import { HANDLE_RE, linksIn } from "./forum-markup.ts";

export type ForumMode = "off" | "staff" | "open";
export type ReadAccess = "everyone" | "members";
export type JoinPolicy = "open" | "approval";
export type Role = "member" | "moderator" | "admin";
export type TrustLevel = 0 | 1 | 2 | 3;
export type Standing = "active" | "pending" | "muted" | "suspended" | "banned";

export interface TrustThresholds {
  memberDays: number; memberPosts: number;
  regularDays: number; regularPoints: number;
  leaderDays: number; leaderPoints: number;
}

export interface ForumSettings {
  /** off: nobody sees the forum. staff: only moderators and admins (to set up and test). open: everyone. */
  mode: ForumMode;
  /** Who can read when it is open: everyone, or signed-in members only. */
  readAccess: ReadAccess;
  /** approval: new forum members wait for a moderator before they can post. */
  joinPolicy: JoinPolicy;
  /** Private messages between members. */
  messages: boolean;
  /** Lowest trust level that may start topics (anyone can reply). */
  topicTrust: TrustLevel;
  /** Give members who join now the Founding member badge (switch off after the beta). */
  foundingMembers: boolean;
  /** Report weight that hides a post until a moderator looks (a Regular's report counts 2, a Leader's 3). */
  autoHideWeight: number;
  /** Posts containing these words are refused. */
  blockedWords: string[];
  /** Posts containing these words go up but are sent to the report queue. */
  flaggedWords: string[];
  /** Links to these sites (and their subdomains) are refused. */
  blockedDomains: string[];
  trust: TrustThresholds;
}

export const DEFAULT_TRUST: TrustThresholds = {
  memberDays: 3, memberPosts: 3,
  regularDays: 30, regularPoints: 50,
  leaderDays: 90, leaderPoints: 300,
};

export const DEFAULT_FORUM_SETTINGS: ForumSettings = {
  mode: "off",
  readAccess: "everyone",
  joinPolicy: "open",
  messages: true,
  topicTrust: 1,
  foundingMembers: true,
  autoHideWeight: 3,
  blockedWords: [],
  flaggedWords: [],
  blockedDomains: [],
  trust: DEFAULT_TRUST,
};

function wordList(value: unknown, label: string, domains = false): string[] {
  if (value === undefined) return [];
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\n,]/) : null;
  if (!raw) throw new Error(`${label} must be a list`);
  const out = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") throw new Error(`${label} must be a list of words`);
    let word = item.trim().toLowerCase();
    if (domains) word = word.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
    if (!word) continue;
    if (word.length > 80) throw new Error(`${label}: "${word.slice(0, 20)}…" is too long`);
    if (domains && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(word)) throw new Error(`${label}: "${word}" is not a web address like example.com`);
    out.add(word);
  }
  if (out.size > 500) throw new Error(`${label}: keep it under 500 entries`);
  return [...out];
}

function whole(value: unknown, fallback: number, min: number, max: number, label: string): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${label} must be a whole number from ${min} to ${max}`);
  return n;
}

/** Checks settings from the admin console; fields missing from older saves keep their defaults. */
export function validateForumSettings(value: unknown): ForumSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Settings must be an object");
  const input = value as Record<string, unknown>;
  const d = DEFAULT_FORUM_SETTINGS;
  const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T, label: string): T => {
    if (v === undefined) return fallback;
    if (!allowed.includes(v as T)) throw new Error(`${label} must be one of: ${allowed.join(", ")}`);
    return v as T;
  };
  const t = (input.trust && typeof input.trust === "object" ? input.trust : {}) as Record<string, unknown>;
  const trust: TrustThresholds = {
    memberDays: whole(t.memberDays, DEFAULT_TRUST.memberDays, 0, 365, "Days before Member"),
    memberPosts: whole(t.memberPosts, DEFAULT_TRUST.memberPosts, 0, 1000, "Posts before Member"),
    regularDays: whole(t.regularDays, DEFAULT_TRUST.regularDays, 0, 3650, "Days before Regular"),
    regularPoints: whole(t.regularPoints, DEFAULT_TRUST.regularPoints, 0, 100000, "Points before Regular"),
    leaderDays: whole(t.leaderDays, DEFAULT_TRUST.leaderDays, 0, 3650, "Days before Leader"),
    leaderPoints: whole(t.leaderPoints, DEFAULT_TRUST.leaderPoints, 0, 1000000, "Points before Leader"),
  };
  return {
    mode: pick(input.mode, ["off", "staff", "open"] as const, d.mode, "Forum mode"),
    readAccess: pick(input.readAccess, ["everyone", "members"] as const, d.readAccess, "Who can read"),
    joinPolicy: pick(input.joinPolicy, ["open", "approval"] as const, d.joinPolicy, "Who can post"),
    messages: input.messages === undefined ? d.messages : input.messages === true,
    topicTrust: whole(input.topicTrust, d.topicTrust, 0, 3, "Trust level to start topics") as TrustLevel,
    foundingMembers: input.foundingMembers === undefined ? d.foundingMembers : input.foundingMembers === true,
    autoHideWeight: whole(input.autoHideWeight, d.autoHideWeight, 1, 20, "Report weight that hides a post"),
    blockedWords: wordList(input.blockedWords, "Blocked words"),
    flaggedWords: wordList(input.flaggedWords, "Flagged words"),
    blockedDomains: wordList(input.blockedDomains, "Blocked sites", true),
    trust,
  };
}

// ── Trust levels ─────────────────────────────────────────────────────────────

export const TRUST_NAMES = ["New", "Member", "Regular", "Leader"] as const;
export const TRUST_UNLOCKS = [
  "Read, reply and react; one link per post; five new conversations a day",
  "Start topics, post links, message anyone who accepts",
  "Reports count double; edit own posts any time",
  "Hide spam until a moderator reviews it; move topics between categories",
] as const;

const DAY = 24 * 60 * 60;

export interface TrustFacts {
  joinedAt: number | null;
  postCount: number;
  points: number;
  lastRemovalAt: number | null;
  lastWarningAt: number | null;
  leaderConfirmed: boolean;
  override: number | null;
}

export function trustLevel(f: TrustFacts, t: TrustThresholds, now: number): TrustLevel {
  if (f.override !== null && f.override >= 0 && f.override <= 3) return f.override as TrustLevel;
  if (!f.joinedAt) return 0;
  const days = (now - f.joinedAt) / DAY;
  const recentRemoval = !!f.lastRemovalAt && now - f.lastRemovalAt < 30 * DAY;
  const recentWarning = !!f.lastWarningAt && now - f.lastWarningAt < 30 * DAY;
  const member = days >= t.memberDays && f.postCount >= t.memberPosts && !recentRemoval;
  if (!member) return 0;
  const regular = days >= t.regularDays && f.points >= t.regularPoints && !recentWarning;
  if (!regular) return 1;
  const leader = days >= t.leaderDays && f.points >= t.leaderPoints && f.leaderConfirmed;
  return leader ? 3 : 2;
}

export interface StandingFacts { status: string; mutedUntil: number | null; suspendedUntil: number | null }

/** Banned beats suspended beats muted beats waiting for approval. */
export function standingOf(f: StandingFacts, now: number): Standing {
  if (f.status === "banned") return "banned";
  if (f.suspendedUntil && f.suspendedUntil > now) return "suspended";
  if (f.mutedUntil && f.mutedUntil > now) return "muted";
  if (f.status === "pending") return "pending";
  return "active";
}

// ── Ranking points ───────────────────────────────────────────────────────────

export const POINTS = {
  /** "Helpful" or "Insightful" from another member. */
  reaction: 2,
  reactionDailyCap: 20,
  /** Reply accepted as the answer. */
  answer: 15,
  /** Someone else replies to your topic or post. */
  replied: 1,
  repliedDailyCap: 5,
  /** A moderator removes your post. */
  removed: -10,
} as const;

/** Reactions earn points only from members at trust level 1 or higher whose forum account is at least three days old. */
export function reactionEarnsPoints(giver: { trust: TrustLevel; joinedAt: number | null; staff: boolean }, now: number): boolean {
  if (giver.staff) return true;
  if (giver.trust < 1 || !giver.joinedAt) return false;
  return now - giver.joinedAt >= 3 * DAY;
}

/** How much of an award still fits under today's cap. */
export const cappedAward = (amount: number, alreadyToday: number, cap: number) => Math.max(0, Math.min(amount, cap - alreadyToday));

/** Start of a leaderboard period in epoch seconds (UTC): Monday for the week, the 1st for the month. */
export function periodStart(period: "week" | "month" | "all", now: number): number {
  if (period === "all") return 0;
  const d = new Date(now * 1000);
  if (period === "month") return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
  const sinceMonday = (d.getUTCDay() + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - sinceMonday) / 1000;
}

export const startOfDay = (now: number) => now - (now % DAY);

// ── Badges ───────────────────────────────────────────────────────────────────

export interface Badge { key: string; label: string; description: string }

export interface BadgeFacts {
  postCount: number;
  answers: number;
  reactionsReceived: number;
  founding: boolean;
  verifiedTitle: string | null;
  role: Role;
  trust: TrustLevel;
  /** Program categories with 25 or more accepted answers. */
  specialistIn: string[];
}

export function badgesFor(f: BadgeFacts): Badge[] {
  const out: Badge[] = [];
  if (f.role === "admin") out.push({ key: "admin", label: "Admin", description: "Runs the forum" });
  if (f.role === "moderator") out.push({ key: "moderator", label: "Moderator", description: "Keeps discussions on track" });
  if (f.verifiedTitle) out.push({ key: "verified", label: "Verified professional", description: f.verifiedTitle });
  if (f.founding) out.push({ key: "founding", label: "Founding member", description: "Joined during the beta" });
  if (f.trust === 3) out.push({ key: "leader", label: "Leader", description: "Trust level 3, confirmed by an admin" });
  for (const name of f.specialistIn) out.push({ key: `specialist:${name}`, label: `${name} specialist`, description: "25 accepted answers in this program" });
  const helpful = f.reactionsReceived >= 200 ? 200 : f.reactionsReceived >= 50 ? 50 : f.reactionsReceived >= 10 ? 10 : 0;
  if (helpful) out.push({ key: `helpful-${helpful}`, label: `Helpful ×${helpful}`, description: `${helpful} or more Helpful and Insightful reactions` });
  if (f.answers >= 1) out.push({ key: "first-answer", label: "First answer", description: "A reply accepted as the answer" });
  if (f.postCount >= 1) out.push({ key: "first-post", label: "First post", description: "Posted in the forum" });
  return out;
}

// ── Text ─────────────────────────────────────────────────────────────────────

export const LIMITS = {
  titleMin: 5, titleMax: 150,
  topicBodyMin: 10, bodyMax: 20000,
  replyBodyMin: 2,
  messageMax: 5000,
  bioMax: 300,
  noteMax: 500,
  reasonMax: 300,
} as const;

/** NFC, no control characters, at most one blank line in a row, trimmed. */
export function cleanText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g, "")
    .replace(/\t/g, "  ")
    .replace(/[  ]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** One line, single spaces. */
export const cleanLine = (value: unknown) => cleanText(value).replace(/\s+/g, " ");

export const RESERVED_HANDLES = new Set([
  "admin", "administrator", "moderator", "mod", "mods", "staff", "team", "support", "help", "system", "root",
  "official", "sanctionnews", "sanction-news", "sanctionsnews", "globalreport", "theglobalreport", "ofac", "ofsi",
  "treasury", "deleted", "deleted-member", "anonymous", "everyone", "here", "null", "undefined", "forum", "news",
]);

/** A checked forum name: ok with the cleaned name, or not ok with the reason. */
export function validateHandle(value: unknown): { ok: boolean; handle: string; error: string } {
  const handle = typeof value === "string" ? value.trim().replace(/^@/, "") : "";
  const fail = (error: string) => ({ ok: false, handle: "", error });
  if (handle.length < 3 || handle.length > 24) return fail("Forum names are 3 to 24 characters long.");
  if (!HANDLE_RE.test(handle)) return fail("Use letters, numbers, dots, dashes or underscores, starting with a letter or number.");
  if (RESERVED_HANDLES.has(handle.toLowerCase().replace(/[._]/g, "-")) || RESERVED_HANDLES.has(handle.toLowerCase())) {
    return fail("That name is reserved. Please pick another.");
  }
  return { ok: true, handle, error: "" };
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The first listed word or phrase that appears as a whole word, or null. */
export function findListedWord(text: string, words: string[]): string | null {
  if (!words.length) return null;
  const lower = text.toLowerCase();
  for (const word of words) {
    if (!word) continue;
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(word)}($|[^\\p{L}\\p{N}])`, "u");
    if (re.test(lower)) return word;
  }
  return null;
}

export function linkHosts(text: string): string[] {
  const hosts: string[] = [];
  for (const href of linksIn(text)) {
    try { hosts.push(new URL(href).hostname.toLowerCase().replace(/^www\./, "")); } catch { /* not a URL */ }
  }
  return hosts;
}

export function blockedDomainIn(text: string, domains: string[]): string | null {
  if (!domains.length) return null;
  for (const host of linkHosts(text)) {
    const hit = domains.find(d => host === d || host.endsWith(`.${d}`));
    if (hit) return hit;
  }
  return null;
}

export const linkCount = (text: string) => linksIn(text).length;

// ── Permissions that need no database ────────────────────────────────────────

/** Edits after this keep the earlier version as a revision. */
export const FREE_EDIT_SECONDS = 30 * 60;
/** New and Member trust levels can edit their posts for a day; Regulars and staff any time. */
export const EDIT_WINDOW_SECONDS = 24 * 60 * 60;

export function canEditOwnPost(p: { trust: TrustLevel; staff: boolean; createdAt: number }, now: number): boolean {
  return p.staff || p.trust >= 2 || now - p.createdAt <= EDIT_WINDOW_SECONDS;
}

/** A report from a Regular counts double, from a Leader or staff three times. */
export const reportWeight = (trust: TrustLevel, staff: boolean) => staff ? 3 : trust >= 3 ? 3 : trust === 2 ? 2 : 1;

export const REPORT_REASONS = [
  { key: "spam", label: "Spam or advertising" },
  { key: "abuse", label: "Harassment or abuse" },
  { key: "wrong-listing", label: "Wrong about a sanctions listing" },
  { key: "privacy", label: "Shares someone's personal information" },
  { key: "illegal", label: "Illegal content" },
  { key: "other", label: "Something else" },
] as const;
export type ReportReason = typeof REPORT_REASONS[number]["key"];
export const reportReasonLabel = (key: string) => REPORT_REASONS.find(r => r.key === key)?.label ?? (key === "filter" ? "Flagged word" : key);

export const MOD_LIMITS = {
  /** Moderators can suspend for up to a week; longer suspensions and bans are for admins. */
  moderatorSuspendDays: 7,
  muteDays: 30,
  suspendDays: 365,
  appealDays: 30,
} as const;

/** New members can start this many conversations a day; others twenty. */
export const newConversationLimit = (trust: TrustLevel, staff: boolean) => staff ? 100 : trust >= 1 ? 20 : 5;
