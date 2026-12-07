/**
 * Forum storage basics: the D1 handle, forum settings, who is asking (the
 * "viewer") and what they may see. Tables are in migrations/0004_forum.sql.
 *
 * Server-only. Browser code talks to /api/forum/* instead.
 */
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { alertStateGet, alertStateSet } from "./alert-state.ts";
import { currentMember, type SignedIn } from "./members.ts";
import {
  DEFAULT_FORUM_SETTINGS, standingOf, TRUST_NAMES, trustLevel, validateForumSettings,
  type ForumSettings, type Role, type Standing, type TrustLevel,
} from "./forum-rules.ts";

export const nowSeconds = () => Math.floor(Date.now() / 1000);

export async function forumDb(): Promise<D1Database> {
  const { env } = await getCloudflareContext({ async: true });
  if (!env.ALERT_DB) throw new Error("The forum needs the ALERT_DB database");
  return env.ALERT_DB;
}

/** A refusal with a message the member can read, and the HTTP status to send. */
export class ForumError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

// ── Settings ─────────────────────────────────────────────────────────────────

const SETTINGS_KEY = "forum:settings";

export async function loadForumSettings(): Promise<ForumSettings> {
  try {
    const stored = await alertStateGet(SETTINGS_KEY);
    return stored ? validateForumSettings(JSON.parse(stored)) : DEFAULT_FORUM_SETTINGS;
  } catch (error) {
    console.error("[forum] Could not load settings; the forum stays off", error);
    return DEFAULT_FORUM_SETTINGS;
  }
}

export async function saveForumSettings(value: unknown): Promise<ForumSettings> {
  const settings = validateForumSettings(value);
  await alertStateSet(SETTINGS_KEY, JSON.stringify(settings));
  return settings;
}

// ── Forum members ────────────────────────────────────────────────────────────

export interface ForumMemberRow {
  member_id: string;
  handle: string | null;
  bio: string | null;
  role: string;
  status: string;
  trust_override: number | null;
  leader_confirmed: number;
  verified_title: string | null;
  founding: number;
  dm_policy: string;
  hide_from_board: number;
  muted_until: number | null;
  suspended_until: number | null;
  points: number;
  post_count: number;
  last_removal_at: number | null;
  last_warning_at: number | null;
  handle_changed_at: number | null;
  joined_at: number | null;
  created_at: number;
  last_seen_at: number | null;
}

export const roleOf = (value: string | null | undefined): Role => value === "admin" || value === "moderator" ? value : "member";

export function trustOfRow(row: Pick<ForumMemberRow, "joined_at" | "post_count" | "points" | "last_removal_at" | "last_warning_at" | "leader_confirmed" | "trust_override">, settings: ForumSettings, now: number): TrustLevel {
  return trustLevel({
    joinedAt: row.joined_at, postCount: row.post_count, points: row.points,
    lastRemovalAt: row.last_removal_at, lastWarningAt: row.last_warning_at,
    leaderConfirmed: !!row.leader_confirmed, override: row.trust_override,
  }, settings.trust, now);
}

export async function forumMemberById(memberId: string): Promise<ForumMemberRow | null> {
  return (await forumDb()).prepare("SELECT * FROM forum_member WHERE member_id = ?1").bind(memberId).first<ForumMemberRow>();
}

export async function forumMemberByHandle(handle: string): Promise<ForumMemberRow | null> {
  return (await forumDb()).prepare("SELECT * FROM forum_member WHERE handle = ?1 AND joined_at IS NOT NULL").bind(handle.replace(/^@/, "")).first<ForumMemberRow>();
}

/** Creates the forum row for a member account if it is missing (an admin giving a role before they join). */
export async function ensureForumMember(memberId: string): Promise<void> {
  await (await forumDb()).prepare(
    "INSERT OR IGNORE INTO forum_member (member_id, status, created_at) VALUES (?1, 'active', ?2)",
  ).bind(memberId, nowSeconds()).run();
}

/** How a post or message author appears to others. Deleted accounts appear as "Deleted member". */
export interface AuthorView {
  handle: string | null;
  role: Role;
  trust: TrustLevel;
  rank: string;
  verified: string | null;
  founding: boolean;
  banned: boolean;
}

export type AuthorColumns = {
  handle: string | null; role: string | null; status: string | null; trust_override: number | null; leader_confirmed: number | null;
  verified_title: string | null; founding: number | null; points: number | null; post_count: number | null;
  last_removal_at: number | null; last_warning_at: number | null; joined_at: number | null;
};

/** SQL columns to select alongside a row joined to forum_member as `fm` (prefix keeps names apart). */
export const AUTHOR_SQL = "fm.handle AS a_handle, fm.role AS a_role, fm.status AS a_status, fm.trust_override AS a_trust_override, " +
  "fm.leader_confirmed AS a_leader_confirmed, fm.verified_title AS a_verified_title, fm.founding AS a_founding, fm.points AS a_points, " +
  "fm.post_count AS a_post_count, fm.last_removal_at AS a_last_removal_at, fm.last_warning_at AS a_last_warning_at, fm.joined_at AS a_joined_at";

export function authorFromRow(row: Record<string, unknown>, settings: ForumSettings, now: number): AuthorView {
  const handle = (row.a_handle as string | null) ?? null;
  if (!handle) return { handle: null, role: "member", trust: 0, rank: "Deleted member", verified: null, founding: false, banned: false };
  const trust = trustOfRow({
    joined_at: row.a_joined_at as number | null, post_count: Number(row.a_post_count ?? 0), points: Number(row.a_points ?? 0),
    last_removal_at: row.a_last_removal_at as number | null, last_warning_at: row.a_last_warning_at as number | null,
    leader_confirmed: Number(row.a_leader_confirmed ?? 0), trust_override: row.a_trust_override as number | null,
  }, settings, now);
  return {
    handle, role: roleOf(row.a_role as string), trust, rank: TRUST_NAMES[trust],
    verified: (row.a_verified_title as string | null) ?? null, founding: !!row.a_founding, banned: row.a_status === "banned",
  };
}

// ── The viewer ───────────────────────────────────────────────────────────────

export interface Viewer {
  settings: ForumSettings;
  signedIn: SignedIn | null;
  memberId: string | null;
  fm: ForumMemberRow | null;
  /** Picked a forum name and accepted the guidelines. */
  joined: boolean;
  handle: string | null;
  role: Role;
  staff: boolean;
  trust: TrustLevel;
  standing: Standing;
  /** The forum is visible to this viewer (open, or staff-only and they are staff). */
  visible: boolean;
  /** Visible and readable (members-only forums need a signed-in member). */
  canRead: boolean;
  /** May post, react and message: joined, active, not muted, suspended or banned. */
  active: boolean;
}

export async function loadViewer(request: Request, settings?: ForumSettings): Promise<Viewer> {
  const forumSettings = settings ?? await loadForumSettings();
  let signedIn: SignedIn | null = null;
  try { signedIn = await currentMember(request); } catch { signedIn = null; }
  const fm = signedIn ? await forumMemberById(signedIn.member.id) : null;
  return buildViewer(forumSettings, signedIn, fm, nowSeconds());
}

export function buildViewer(settings: ForumSettings, signedIn: SignedIn | null, fm: ForumMemberRow | null, now: number): Viewer {
  const role = roleOf(fm?.role);
  const staff = role !== "member" && fm?.status !== "banned";
  const joined = !!fm?.handle && !!fm.joined_at;
  const standing: Standing = fm ? standingOf({ status: fm.status, mutedUntil: fm.muted_until, suspendedUntil: fm.suspended_until }, now) : "active";
  const visible = settings.mode === "open" || (settings.mode === "staff" && staff);
  const canRead = visible && (settings.readAccess === "everyone" || !!signedIn) && standing !== "suspended" && standing !== "banned";
  return {
    settings, signedIn, memberId: signedIn?.member.id ?? null, fm,
    joined, handle: joined ? fm!.handle : null, role, staff,
    trust: fm ? trustOfRow(fm, settings, now) : 0,
    standing,
    visible,
    canRead,
    active: visible && !!signedIn && joined && standing === "active",
  };
}

/** Why this viewer cannot post right now, or null if they can. */
export function cannotPostReason(v: Viewer): string | null {
  if (!v.visible) return "The forum isn't open.";
  if (!v.signedIn) return "Sign in to take part.";
  if (!v.joined) return "Pick a forum name first.";
  switch (v.standing) {
    case "pending": return "Your forum membership is waiting for a moderator to approve it.";
    case "muted": return `You can't post until ${dateText(v.fm?.muted_until)}.`;
    case "suspended": return `Your forum access is suspended until ${dateText(v.fm?.suspended_until)}.`;
    case "banned": return "Your forum access has been removed.";
    default: return null;
  }
}

const dateText = (seconds: number | null | undefined) =>
  seconds ? new Date(seconds * 1000).toUTCString().replace(/:\d\d GMT$/, " UTC") : "later";

export function requireActive(v: Viewer): void {
  const reason = cannotPostReason(v);
  if (reason) throw new ForumError(reason, v.signedIn ? 403 : 401);
}

// ── Categories and who may see them ──────────────────────────────────────────

export interface CategoryRow {
  id: number;
  slug: string;
  name: string;
  description: string;
  grp: string;
  position: number;
  program: string | null;
  read_access: "everyone" | "members" | "granted" | "staff";
  post_access: "members" | "staff";
  archived: number;
  created_at: number;
}

export async function allCategories(): Promise<CategoryRow[]> {
  const { results } = await (await forumDb()).prepare("SELECT * FROM forum_category ORDER BY position, id").all<CategoryRow>();
  return results;
}

export async function categoryBySlug(slug: string): Promise<CategoryRow | null> {
  return (await forumDb()).prepare("SELECT * FROM forum_category WHERE slug = ?1").bind(slug).first<CategoryRow>();
}

export async function categoryById(id: number): Promise<CategoryRow | null> {
  return (await forumDb()).prepare("SELECT * FROM forum_category WHERE id = ?1").bind(id).first<CategoryRow>();
}

/** Categories this member has been let into (grants without an end date, or not yet ended). */
export async function grantedCategoryIds(memberId: string | null): Promise<Set<number>> {
  if (!memberId) return new Set();
  const { results } = await (await forumDb()).prepare(
    "SELECT category_id FROM forum_category_access WHERE member_id = ?1 AND (expires_at IS NULL OR expires_at > ?2)",
  ).bind(memberId, nowSeconds()).all<{ category_id: number }>();
  return new Set(results.map(r => r.category_id));
}

export function canReadCategory(v: Viewer, c: CategoryRow, grants: Set<number>): boolean {
  if (!v.canRead) return false;
  if (v.staff) return true;
  switch (c.read_access) {
    case "everyone": return true;
    case "members": return !!v.signedIn;
    case "granted": return grants.has(c.id);
    default: return false;
  }
}

export function canPostInCategory(v: Viewer, c: CategoryRow, grants: Set<number>): boolean {
  if (!v.active || c.archived || !canReadCategory(v, c, grants)) return false;
  return c.post_access === "members" || v.staff;
}

export interface Readable { categories: CategoryRow[]; grants: Set<number>; ids: number[] }

export async function readableCategories(v: Viewer): Promise<Readable> {
  const [categories, grants] = await Promise.all([allCategories(), grantedCategoryIds(v.memberId)]);
  const readable = categories.filter(c => canReadCategory(v, c, grants));
  return { categories: readable, grants, ids: readable.map(c => c.id) };
}

/** Whether another member (not the viewer) may read a category: for mention and follower notifications. */
export async function memberCanReadCategory(memberId: string, c: CategoryRow, settings: ForumSettings): Promise<boolean> {
  const fm = await forumMemberById(memberId);
  if (!fm?.joined_at) return false;
  const staff = roleOf(fm.role) !== "member";
  if (staff) return true;
  if (settings.mode !== "open") return false;
  if (c.read_access === "everyone" || c.read_access === "members") return true;
  if (c.read_access === "staff") return false;
  return (await grantedCategoryIds(memberId)).has(c.id);
}

// ── Notifications and the staff log ──────────────────────────────────────────

export interface NotificationInput {
  memberId: string;
  kind: "reply" | "mention" | "answer" | "moderation" | "appeal" | "approved" | "role";
  actorId?: string | null;
  topicId?: number | null;
  postId?: number | null;
  text?: string | null;
  actionId?: number | null;
}

export function notificationStatement(db: D1Database, n: NotificationInput, now = nowSeconds()): D1PreparedStatement {
  return db.prepare(
    "INSERT INTO forum_notification (member_id, kind, actor_id, topic_id, post_id, text, action_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
  ).bind(n.memberId, n.kind, n.actorId ?? null, n.topicId ?? null, n.postId ?? null, n.text?.slice(0, 500) ?? null, n.actionId ?? null, now);
}

/** Who did something on the staff side: the admin console, or a staff member signed in to the forum. */
export type StaffActor =
  | { kind: "admin" }
  | { kind: "member"; viewer: Viewer };

export const actorId = (a: StaffActor) => a.kind === "admin" ? "admin" : a.viewer.memberId!;
export const actorName = (a: StaffActor) => a.kind === "admin" ? "Admin console" : `@${a.viewer.handle ?? "staff"}`;
export const actorIsAdmin = (a: StaffActor) => a.kind === "admin" || a.viewer.role === "admin";

export interface LogInput {
  action: string;
  targetType?: string | null;
  targetId?: string | number | null;
  memberId?: string | null;
  reason?: string | null;
  detail?: Record<string, unknown> | null;
}

/** Writes a staff log entry and returns its id. */
export async function logAction(actor: StaffActor, entry: LogInput): Promise<number> {
  const row = await (await forumDb()).prepare(
    "INSERT INTO forum_mod_log (actor, actor_name, action, target_type, target_id, member_id, reason, detail, created_at) " +
    "VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) RETURNING id",
  ).bind(
    actorId(actor), actorName(actor), entry.action, entry.targetType ?? null,
    entry.targetId === undefined || entry.targetId === null ? null : String(entry.targetId),
    entry.memberId ?? null, entry.reason?.slice(0, 300) ?? null,
    entry.detail ? JSON.stringify(entry.detail).slice(0, 2000) : null, nowSeconds(),
  ).first<{ id: number }>();
  return row?.id ?? 0;
}

/** Recounts a member's visible posts and points after anything that changes them. */
export function recountStatements(db: D1Database, memberId: string): D1PreparedStatement[] {
  return [
    db.prepare(
      "UPDATE forum_member SET post_count = (SELECT COUNT(*) FROM forum_post WHERE author_id = ?1 AND status = 'visible'), " +
      "points = (SELECT COALESCE(SUM(amount), 0) FROM forum_points WHERE member_id = ?1 AND voided = 0) WHERE member_id = ?1",
    ).bind(memberId),
  ];
}

export async function recount(memberIds: (string | null | undefined)[]): Promise<void> {
  const db = await forumDb();
  const ids = [...new Set(memberIds.filter((id): id is string => !!id))];
  if (ids.length) await db.batch(ids.flatMap(id => recountStatements(db, id)));
}
