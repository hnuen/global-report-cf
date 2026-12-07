/**
 * Reports, appeals and staff actions. Every action is written to the staff
 * log (forum_mod_log); actions on a member send them the reason, and they can
 * appeal once within 30 days to a different staff member. Server-only.
 *
 * Who can do what (community roadmap, section 3):
 *   moderators: hide and restore posts and private messages that were
 *     reported, lock, pin, move and hide topics, warn, mute up to 30 days,
 *     suspend up to 7 days, approve new members, decide appeals.
 *   admins (forum role, or the admin console): all of that, plus bans, longer
 *     suspensions, roles, trust levels, badges, points and category access.
 */
import { plainText } from "./forum-markup.ts";
import {
  cleanLine, cleanText, LIMITS, MOD_LIMITS, REPORT_REASONS, reportReasonLabel, reportWeight, TRUST_NAMES,
} from "./forum-rules.ts";
import { adjustment, removalPenalty, voidPostPoints, type PostRef } from "./forum-points.ts";
import {
  actorId, actorIsAdmin, actorName, AUTHOR_SQL, authorFromRow, canReadCategory, categoryById, categoryBySlug, ensureForumMember,
  ForumError, forumDb, forumMemberByHandle, forumMemberById, grantedCategoryIds, logAction, notificationStatement, nowSeconds,
  recount, roleOf, trustOfRow, type CategoryRow, type ForumMemberRow, type StaffActor, type Viewer,
} from "./forum-store.ts";
import { standingOf, type ForumSettings, type Role } from "./forum-rules.ts";
import { checkRateLimit } from "./rate-limit.ts";

const DAY = 24 * 60 * 60;
const json = (ids: (number | string)[]) => JSON.stringify(ids);

// ── Reports from members ─────────────────────────────────────────────────────

export async function createReport(v: Viewer, input: Record<string, unknown>) {
  if (!v.signedIn || !v.joined || !v.memberId) throw new ForumError("Join the forum to report something.", 401);
  if (v.standing === "banned") throw new ForumError("Your forum access has been removed.", 403);
  const reason = String(input.reason ?? "");
  if (!REPORT_REASONS.some(r => r.key === reason)) throw new ForumError("Choose a reason.");
  const note = cleanText(input.note);
  if (note.length > LIMITS.noteMax) throw new ForumError(`Keep the note under ${LIMITS.noteMax} characters.`);
  if (reason === "other" && note.length < 3) throw new ForumError("Tell the moderators what is wrong.");
  if (!await checkRateLimit(`forum-report:${v.memberId}`, 20, DAY, { failClosed: true })) throw new ForumError("You've sent a lot of reports today. The moderators will get to them.", 429);
  const db = await forumDb();
  const type = String(input.type ?? "");
  let targetId: string;
  let targetMember: string | null;
  let post: { id: number; status: string } | null = null;
  if (type === "post") {
    const row = await db.prepare("SELECT p.id, p.status, p.author_id, t.category_id, t.status AS topic_status FROM forum_post p JOIN forum_topic t ON t.id = p.topic_id WHERE p.id = ?1")
      .bind(Number(input.id)).first<{ id: number; status: string; author_id: string | null; category_id: number; topic_status: string }>();
    const category = row ? await categoryById(row.category_id) : null;
    if (!row || !category || !canReadCategory(v, category, await grantedCategoryIds(v.memberId)) || (row.status !== "visible" && row.status !== "flagged")) {
      throw new ForumError("That post doesn't exist.", 404);
    }
    if (row.author_id === v.memberId) throw new ForumError("You can't report your own post.");
    targetId = String(row.id); targetMember = row.author_id; post = row;
  } else if (type === "message") {
    const row = await db.prepare(
      "SELECT m.id, m.sender_id FROM forum_message m JOIN forum_conversation c ON c.id = m.conversation_id WHERE m.id = ?1 AND (c.a_id = ?2 OR c.b_id = ?2)",
    ).bind(Number(input.id), v.memberId).first<{ id: number; sender_id: string }>();
    if (!row) throw new ForumError("That message doesn't exist.", 404);
    if (row.sender_id === v.memberId) throw new ForumError("You can't report your own message.");
    targetId = String(row.id); targetMember = row.sender_id;
  } else if (type === "member") {
    const fm = await forumMemberByHandle(String(input.id ?? ""));
    if (!fm) throw new ForumError("No member has that forum name.", 404);
    if (fm.member_id === v.memberId) throw new ForumError("You can't report yourself.");
    targetId = fm.member_id; targetMember = fm.member_id;
  } else {
    throw new ForumError("Choose what to report.");
  }
  const already = await db.prepare("SELECT id FROM forum_report WHERE reporter_id = ?1 AND target_type = ?2 AND target_id = ?3 AND status = 'open'")
    .bind(v.memberId, type, targetId).first();
  if (already) return { ok: true, already: true, hidden: false };
  const weight = reportWeight(v.trust, v.staff);
  const now = nowSeconds();
  await db.prepare(
    "INSERT INTO forum_report (reporter_id, target_type, target_id, target_member_id, reason, note, weight, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
  ).bind(v.memberId, type, targetId, targetMember, reason, note || null, weight, now).run();

  let hidden = false;
  if (post && post.status === "visible") {
    const sum = await db.prepare("SELECT COALESCE(SUM(weight), 0) AS w FROM forum_report WHERE target_type = 'post' AND target_id = ?1 AND status = 'open'")
      .bind(targetId).first<{ w: number }>();
    // Enough reports, or spam flagged by a Leader or staff member, hides the post until a moderator looks.
    if (Number(sum?.w ?? 0) >= v.settings.autoHideWeight || (reason === "spam" && (v.trust >= 3 || v.staff))) {
      const res = await db.prepare("UPDATE forum_post SET status = 'flagged' WHERE id = ?1 AND status = 'visible'").bind(post.id).run();
      hidden = !!res.meta.changes;
      if (hidden) await recount([targetMember]);
    }
  }
  return { ok: true, already: false, hidden };
}

const APPEALABLE = new Set(["hidePost", "hideTopic", "hideMessage", "warn", "mute", "suspend", "ban", "clearHandle"]);

export async function createAppeal(v: Viewer, input: Record<string, unknown>) {
  if (!v.signedIn || !v.memberId || !v.fm) throw new ForumError("Sign in first.", 401);
  const note = cleanText(input.note);
  if (note.length < 10) throw new ForumError("Explain in a sentence or two why the decision should change.");
  if (note.length > 1000) throw new ForumError("Keep the appeal under 1,000 characters.");
  const db = await forumDb();
  const action = await db.prepare("SELECT * FROM forum_mod_log WHERE id = ?1 AND member_id = ?2").bind(Number(input.actionId), v.memberId)
    .first<{ id: number; action: string; created_at: number }>();
  if (!action) throw new ForumError("That decision doesn't exist.", 404);
  if (!APPEALABLE.has(action.action)) throw new ForumError("This decision can't be appealed.");
  if (nowSeconds() - action.created_at > MOD_LIMITS.appealDays * DAY) throw new ForumError(`Appeals are possible for ${MOD_LIMITS.appealDays} days after a decision.`);
  try {
    await db.prepare("INSERT INTO forum_appeal (action_id, member_id, note, created_at) VALUES (?1, ?2, ?3, ?4)").bind(action.id, v.memberId, note, nowSeconds()).run();
  } catch (error) {
    if (/UNIQUE/i.test(String(error))) throw new ForumError("You've already appealed this decision.");
    throw error;
  }
  return { ok: true };
}

// ── The queue ────────────────────────────────────────────────────────────────

interface ReportRow {
  id: number; reporter_id: string | null; target_type: string; target_id: string; target_member_id: string | null;
  reason: string; note: string | null; weight: number; status: string; created_at: number; reporter_handle: string | null;
}

export async function moderationQueue(actor: StaffActor, settings: ForumSettings) {
  const db = await forumDb();
  const now = nowSeconds();
  const admin = actor.kind === "admin";
  const { results: reports } = await db.prepare(
    "SELECT r.*, rep.handle AS reporter_handle FROM forum_report r LEFT JOIN forum_member rep ON rep.member_id = r.reporter_id WHERE r.status = 'open' ORDER BY r.created_at LIMIT 300",
  ).all<ReportRow>();

  const groups = new Map<string, { targetType: string; targetId: string; weight: number; firstAt: number; reports: unknown[] }>();
  for (const r of reports) {
    const key = `${r.target_type}:${r.target_id}`;
    const g = groups.get(key) ?? { targetType: r.target_type, targetId: r.target_id, weight: 0, firstAt: r.created_at, reports: [] };
    g.weight += r.weight;
    g.reports.push({ id: r.id, reason: r.reason, reasonLabel: reportReasonLabel(r.reason), note: r.note, reporter: r.reporter_handle ?? (r.reporter_id ? "member" : "Word filter"), weight: r.weight, createdAt: r.created_at });
    groups.set(key, g);
  }
  const postIds = [...groups.values()].filter(g => g.targetType === "post").map(g => Number(g.targetId));
  const messageIds = [...groups.values()].filter(g => g.targetType === "message").map(g => Number(g.targetId));
  const memberIds = [...groups.values()].filter(g => g.targetType === "member").map(g => g.targetId);

  const posts = postIds.length ? (await db.prepare(
    `SELECT p.id, p.body, p.status, p.created_at, p.author_id, t.id AS topic_id, t.title, t.first_post_id, t.status AS topic_status, c.name AS c_name, ${AUTHOR_SQL},
       (SELECT COUNT(*) FROM forum_post x WHERE x.topic_id = p.topic_id AND x.id < p.id) AS before
     FROM forum_post p JOIN forum_topic t ON t.id = p.topic_id JOIN forum_category c ON c.id = t.category_id
     LEFT JOIN forum_member fm ON fm.member_id = p.author_id WHERE p.id IN (SELECT value FROM json_each(?1))`,
  ).bind(json(postIds)).all<Record<string, unknown>>()).results : [];
  const messages = messageIds.length ? (await db.prepare(
    `SELECT m.id, m.body, m.status, m.created_at, m.conversation_id, m.sender_id, c.a_id, c.b_id, sf.handle AS sender_handle,
       ofm.handle AS other_handle
     FROM forum_message m JOIN forum_conversation c ON c.id = m.conversation_id
     LEFT JOIN forum_member sf ON sf.member_id = m.sender_id
     LEFT JOIN forum_member ofm ON ofm.member_id = CASE WHEN c.a_id = m.sender_id THEN c.b_id ELSE c.a_id END
     WHERE m.id IN (SELECT value FROM json_each(?1))`,
  ).bind(json(messageIds)).all<Record<string, unknown>>()).results : [];
  const members = memberIds.length ? (await db.prepare(
    "SELECT * FROM forum_member WHERE member_id IN (SELECT value FROM json_each(?1))",
  ).bind(json(memberIds)).all<ForumMemberRow>()).results : [];

  const items = [];
  for (const g of groups.values()) {
    let content: Record<string, unknown> | null = null;
    if (g.targetType === "post") {
      const p = posts.find(x => String(x.id) === g.targetId);
      if (p) content = {
        postId: p.id, topicId: p.topic_id, topicTitle: p.title, category: p.c_name, first: p.first_post_id === p.id,
        status: p.status, topicStatus: p.topic_status, body: p.body, createdAt: p.created_at, author: authorFromRow(p, settings, now),
        authorId: p.author_id, page: Math.floor(Number(p.before ?? 0) / 20) + 1,
      };
    } else if (g.targetType === "message") {
      const m = messages.find(x => String(x.id) === g.targetId);
      if (m) {
        const { results: context } = await db.prepare(
          `SELECT * FROM (SELECT m2.id, m2.body, m2.status, m2.created_at, f.handle FROM forum_message m2 LEFT JOIN forum_member f ON f.member_id = m2.sender_id
             WHERE m2.conversation_id = ?1 AND m2.id < ?2 ORDER BY m2.id DESC LIMIT 5) ORDER BY id`,
        ).bind(m.conversation_id, m.id).all<{ id: number; body: string; status: string; created_at: number; handle: string | null }>();
        content = {
          messageId: m.id, sender: m.sender_handle, senderId: m.sender_id, recipient: m.other_handle, status: m.status, body: m.body, createdAt: m.created_at,
          context: context.map(x => ({ id: x.id, handle: x.handle, body: x.status === "visible" ? x.body : null, createdAt: x.created_at })),
        };
      }
    } else {
      const fm = members.find(x => x.member_id === g.targetId);
      if (fm) content = {
        memberId: fm.member_id, handle: fm.handle, bio: fm.bio, joinedAt: fm.joined_at, posts: fm.post_count, points: fm.points,
        standing: standingOf({ status: fm.status, mutedUntil: fm.muted_until, suspendedUntil: fm.suspended_until }, now),
        rank: TRUST_NAMES[trustOfRow(fm, settings, now)], role: roleOf(fm.role),
      };
    }
    items.push({ ...g, content });
  }
  items.sort((a, b) => b.weight - a.weight || a.firstAt - b.firstAt);

  const { results: appealRows } = await db.prepare(
    `SELECT a.id, a.note, a.created_at, a.member_id, l.id AS action_id, l.action, l.actor, l.actor_name, l.reason, l.target_type, l.target_id, l.created_at AS action_at, fm.handle
     FROM forum_appeal a JOIN forum_mod_log l ON l.id = a.action_id LEFT JOIN forum_member fm ON fm.member_id = a.member_id
     WHERE a.status = 'open' ORDER BY a.created_at LIMIT 100`,
  ).all<Record<string, unknown>>();
  const appeals = appealRows.map(a => ({
    id: Number(a.id), handle: a.handle, note: a.note, createdAt: a.created_at,
    action: { id: a.action_id, action: a.action, actorName: a.actor_name, reason: a.reason, targetType: a.target_type, targetId: a.target_id, createdAt: a.action_at },
    canDecide: admin || (actor.kind === "member" && a.actor !== actor.viewer.memberId),
  }));

  const { results: pendingRows } = await db.prepare(
    `SELECT fm.member_id, fm.handle, fm.joined_at, m.email FROM forum_member fm JOIN member m ON m.id = fm.member_id
     WHERE fm.status = 'pending' AND fm.joined_at IS NOT NULL ORDER BY fm.joined_at LIMIT 200`,
  ).all<{ member_id: string; handle: string; joined_at: number; email: string }>();
  const pending = pendingRows.map(p => ({ memberId: p.member_id, handle: p.handle, joinedAt: p.joined_at, email: admin ? p.email : null }));

  return {
    reports: items, appeals, pending,
    log: await moderationLog(actor, { limit: 40 }),
    counts: { reports: items.length, appeals: appeals.length, pending: pending.length },
  };
}

export async function moderationLog(_actor: StaffActor, options: { limit?: number; memberId?: string | null } = {}) {
  const limit = Math.max(1, Math.min(500, options.limit ?? 100));
  const { results } = await (await forumDb()).prepare(
    `SELECT l.*, fm.handle AS member_handle FROM forum_mod_log l LEFT JOIN forum_member fm ON fm.member_id = l.member_id
     WHERE (?1 IS NULL OR l.member_id = ?1) ORDER BY l.id DESC LIMIT ?2`,
  ).bind(options.memberId ?? null, limit).all<Record<string, unknown>>();
  return results.map(r => ({
    id: Number(r.id), actor: String(r.actor_name), action: String(r.action), targetType: r.target_type, targetId: r.target_id,
    member: (r.member_handle as string | null) ?? null, reason: r.reason, detail: r.detail ? safeJson(String(r.detail)) : null, createdAt: Number(r.created_at),
  }));
}

const safeJson = (s: string) => { try { return JSON.parse(s); } catch { return null; } };

// ── Staff actions ────────────────────────────────────────────────────────────

interface PostRow { id: number; topic_id: number; author_id: string | null; body: string; status: string }
interface TopicRow { id: number; category_id: number; author_id: string | null; title: string; status: string; first_post_id: number | null }

async function loadPost(postId: unknown) {
  const db = await forumDb();
  const post = await db.prepare("SELECT id, topic_id, author_id, body, status FROM forum_post WHERE id = ?1").bind(Number(postId)).first<PostRow>();
  if (!post) throw new ForumError("That post doesn't exist.", 404);
  const topic = await db.prepare("SELECT id, category_id, author_id, title, status, first_post_id FROM forum_topic WHERE id = ?1").bind(post.topic_id).first<TopicRow>();
  if (!topic) throw new ForumError("That topic doesn't exist.", 404);
  return { post, topic };
}

async function loadTopic(topicId: unknown) {
  const topic = await (await forumDb()).prepare("SELECT id, category_id, author_id, title, status, first_post_id FROM forum_topic WHERE id = ?1").bind(Number(topicId)).first<TopicRow>();
  if (!topic) throw new ForumError("That topic doesn't exist.", 404);
  return topic;
}

/** The member an action targets; moderators may act on members, forum admins also on moderators, the console on anyone. */
async function loadTarget(actor: StaffActor, memberId: unknown): Promise<ForumMemberRow> {
  if (typeof memberId !== "string" || !memberId) throw new ForumError("Choose a member.");
  const fm = await forumMemberById(memberId);
  if (!fm) throw new ForumError("That member hasn't joined the forum.", 404);
  if (actor.kind === "member") {
    if (fm.member_id === actor.viewer.memberId) throw new ForumError("You can't take staff action on yourself.");
    const targetRole = roleOf(fm.role);
    if (targetRole === "admin" || (targetRole === "moderator" && actor.viewer.role !== "admin")) {
      throw new ForumError("Only an admin can act on another member of staff.", 403);
    }
  }
  return fm;
}

function requireReason(input: Record<string, unknown>): string {
  const reason = cleanLine(input.reason).slice(0, LIMITS.reasonMax);
  if (reason.length < 3) throw new ForumError("Give a short reason. The member sees it.");
  return reason;
}

function wholeDays(value: unknown, max: number): number {
  const days = Number(value);
  if (!Number.isInteger(days) || days < 1 || days > max) throw new ForumError(`Choose from 1 to ${max} days.`);
  return days;
}

async function resolveReports(actor: StaffActor, targetType: string, targetId: string | number, status: "actioned" | "dismissed", resolution: string) {
  await (await forumDb()).prepare(
    "UPDATE forum_report SET status = ?3, resolution = ?4, resolved_by = ?5, resolved_at = ?6 WHERE target_type = ?1 AND target_id = ?2 AND status = 'open'",
  ).bind(targetType, String(targetId), status, resolution, actorName(actor), nowSeconds()).run();
}

async function tellMember(memberId: string | null, kind: "moderation" | "appeal" | "approved" | "role", text: string, extra: { actionId?: number; topicId?: number | null; postId?: number | null } = {}) {
  if (!memberId) return;
  const db = await forumDb();
  await notificationStatement(db, { memberId, kind, text, actionId: extra.actionId ?? null, topicId: extra.topicId ?? null, postId: extra.postId ?? null }).run();
}

const until = (seconds: number) => new Date(seconds * 1000).toUTCString().replace(/:\d\d GMT$/, " UTC");

async function hidePost(actor: StaffActor, postId: unknown, reason: string) {
  const { post, topic } = await loadPost(postId);
  if (post.status === "deleted") throw new ForumError("The author already deleted this post.");
  const db = await forumDb();
  const ref: PostRef = { id: post.id, author_id: post.author_id, topic_id: topic.id, category_id: topic.category_id };
  if (post.status !== "hidden") {
    const statements = [
      db.prepare("UPDATE forum_post SET status = 'hidden', hidden_reason = ?2 WHERE id = ?1").bind(post.id, reason),
      voidPostPoints(db, post.id, true),
    ];
    const penalty = removalPenalty(db, ref, true, actorId(actor));
    if (penalty) statements.push(penalty);
    if (post.author_id) statements.push(db.prepare("UPDATE forum_member SET last_removal_at = ?2 WHERE member_id = ?1").bind(post.author_id, nowSeconds()));
    await db.batch(statements);
  }
  await resolveReports(actor, "post", post.id, "actioned", "Post removed");
  const actionId = await logAction(actor, { action: "hidePost", targetType: "post", targetId: post.id, memberId: post.author_id, reason, detail: { topicId: topic.id, excerpt: plainText(post.body, 120) } });
  await tellMember(post.author_id, "moderation", `A moderator removed your post in "${topic.title}". Reason: ${reason}`, { actionId, topicId: topic.id, postId: post.id });
  await recount([post.author_id]);
}

async function restorePost(actor: StaffActor, postId: unknown) {
  const { post, topic } = await loadPost(postId);
  if (post.status !== "hidden" && post.status !== "flagged") throw new ForumError("This post isn't hidden.");
  const db = await forumDb();
  const ref: PostRef = { id: post.id, author_id: post.author_id, topic_id: topic.id, category_id: topic.category_id };
  const statements = [
    db.prepare("UPDATE forum_post SET status = 'visible', hidden_reason = NULL WHERE id = ?1").bind(post.id),
    voidPostPoints(db, post.id, false),
  ];
  const penalty = removalPenalty(db, ref, false, actorId(actor));
  if (penalty) statements.push(penalty);
  await db.batch(statements);
  await resolveReports(actor, "post", post.id, "dismissed", "Post kept");
  await logAction(actor, { action: "restorePost", targetType: "post", targetId: post.id, memberId: post.author_id });
  await recount([post.author_id]);
}

async function hideTopic(actor: StaffActor, topicId: unknown, reason: string) {
  const topic = await loadTopic(topicId);
  const db = await forumDb();
  if (topic.status !== "hidden") {
    const statements = [db.prepare("UPDATE forum_topic SET status = 'hidden' WHERE id = ?1").bind(topic.id)];
    if (topic.first_post_id) {
      const ref: PostRef = { id: topic.first_post_id, author_id: topic.author_id, topic_id: topic.id, category_id: topic.category_id };
      statements.push(voidPostPoints(db, topic.first_post_id, true));
      const penalty = removalPenalty(db, ref, true, actorId(actor));
      if (penalty) statements.push(penalty);
    }
    if (topic.author_id) statements.push(db.prepare("UPDATE forum_member SET last_removal_at = ?2 WHERE member_id = ?1").bind(topic.author_id, nowSeconds()));
    await db.batch(statements);
  }
  if (topic.first_post_id) await resolveReports(actor, "post", topic.first_post_id, "actioned", "Topic removed");
  const actionId = await logAction(actor, { action: "hideTopic", targetType: "topic", targetId: topic.id, memberId: topic.author_id, reason, detail: { title: topic.title } });
  await tellMember(topic.author_id, "moderation", `A moderator removed your topic "${topic.title}". Reason: ${reason}`, { actionId });
  await recount([topic.author_id]);
}

async function restoreTopic(actor: StaffActor, topicId: unknown) {
  const topic = await loadTopic(topicId);
  if (topic.status !== "hidden") throw new ForumError("This topic isn't hidden.");
  const db = await forumDb();
  const statements = [db.prepare("UPDATE forum_topic SET status = 'visible' WHERE id = ?1").bind(topic.id)];
  if (topic.first_post_id) {
    const ref: PostRef = { id: topic.first_post_id, author_id: topic.author_id, topic_id: topic.id, category_id: topic.category_id };
    statements.push(voidPostPoints(db, topic.first_post_id, false));
    const penalty = removalPenalty(db, ref, false, actorId(actor));
    if (penalty) statements.push(penalty);
  }
  await db.batch(statements);
  await logAction(actor, { action: "restoreTopic", targetType: "topic", targetId: topic.id, memberId: topic.author_id });
  await recount([topic.author_id]);
}

async function setMemberColumn(memberId: string, column: "muted_until" | "suspended_until" | "last_warning_at" | "status", value: unknown) {
  await (await forumDb()).prepare(`UPDATE forum_member SET ${column} = ?2 WHERE member_id = ?1`).bind(memberId, value).run();
}

export async function moderate(actor: StaffActor, settings: ForumSettings, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (actor.kind === "member" && !actor.viewer.staff) throw new ForumError("Only moderators can do that.", 403);
  const isAdmin = actorIsAdmin(actor);
  const adminOnly = () => { if (!isAdmin) throw new ForumError("Only an admin can do that.", 403); };
  const db = await forumDb();
  const now = nowSeconds();
  const action = String(input.action ?? "");

  switch (action) {
    case "hidePost": await hidePost(actor, input.postId, requireReason(input)); return { ok: true };
    case "restorePost": await restorePost(actor, input.postId); return { ok: true };
    case "hideTopic": await hideTopic(actor, input.topicId, requireReason(input)); return { ok: true };
    case "restoreTopic": await restoreTopic(actor, input.topicId); return { ok: true };

    case "dismissReports": {
      const type = String(input.targetType ?? "");
      const id = String(input.targetId ?? "");
      if (!["post", "message", "member"].includes(type) || !id) throw new ForumError("Choose the reports to dismiss.");
      if (type === "post") await db.prepare("UPDATE forum_post SET status = 'visible' WHERE id = ?1 AND status = 'flagged'").bind(Number(id)).run();
      await resolveReports(actor, type, id, "dismissed", cleanLine(input.reason).slice(0, 200) || "No action needed");
      await logAction(actor, { action: "dismissReports", targetType: type, targetId: id });
      if (type === "post") {
        const p = await db.prepare("SELECT author_id FROM forum_post WHERE id = ?1").bind(Number(id)).first<{ author_id: string | null }>();
        await recount([p?.author_id]);
      }
      return { ok: true };
    }

    case "lockTopic": case "unlockTopic": case "pinTopic": case "unpinTopic": {
      const topic = await loadTopic(input.topicId);
      const column = action.endsWith("ockTopic") ? "locked" : "pinned";
      const on = action === "lockTopic" || action === "pinTopic";
      await db.prepare(`UPDATE forum_topic SET ${column} = ?2 WHERE id = ?1`).bind(topic.id, on ? 1 : 0).run();
      await logAction(actor, { action, targetType: "topic", targetId: topic.id, memberId: topic.author_id, detail: { title: topic.title } });
      return { ok: true };
    }

    case "moveTopic": {
      const topic = await loadTopic(input.topicId);
      const target = await categoryBySlug(String(input.category ?? ""));
      if (!target) throw new ForumError("Choose a category.");
      await db.batch([
        db.prepare("UPDATE forum_topic SET category_id = ?2 WHERE id = ?1").bind(topic.id, target.id),
        db.prepare("UPDATE forum_points SET category_id = ?2 WHERE topic_id = ?1").bind(topic.id, target.id),
      ]);
      await logAction(actor, { action, targetType: "topic", targetId: topic.id, memberId: topic.author_id, detail: { to: target.slug } });
      return { ok: true };
    }

    case "hideMessage": case "restoreMessage": {
      const message = await db.prepare("SELECT id, sender_id, body FROM forum_message WHERE id = ?1").bind(Number(input.messageId)).first<{ id: number; sender_id: string; body: string }>();
      if (!message) throw new ForumError("That message doesn't exist.", 404);
      // Staff only touch messages a participant has reported.
      const reported = await db.prepare("SELECT 1 AS yes FROM forum_report WHERE target_type = 'message' AND target_id = ?1 LIMIT 1").bind(String(message.id)).first();
      if (!reported) throw new ForumError("Private messages can only be moderated after a participant reports them.", 403);
      if (action === "hideMessage") {
        const reason = requireReason(input);
        await db.prepare("UPDATE forum_message SET status = 'hidden' WHERE id = ?1").bind(message.id).run();
        await resolveReports(actor, "message", message.id, "actioned", "Message removed");
        const actionId = await logAction(actor, { action, targetType: "message", targetId: message.id, memberId: message.sender_id, reason });
        await tellMember(message.sender_id, "moderation", `A moderator removed a private message you sent. Reason: ${reason}`, { actionId });
      } else {
        await db.prepare("UPDATE forum_message SET status = 'visible' WHERE id = ?1").bind(message.id).run();
        await logAction(actor, { action, targetType: "message", targetId: message.id, memberId: message.sender_id });
      }
      return { ok: true };
    }

    case "warn": {
      const fm = await loadTarget(actor, input.memberId);
      const reason = requireReason(input);
      await setMemberColumn(fm.member_id, "last_warning_at", now);
      await resolveReports(actor, "member", fm.member_id, "actioned", "Warned");
      const actionId = await logAction(actor, { action, targetType: "member", targetId: fm.member_id, memberId: fm.member_id, reason });
      await tellMember(fm.member_id, "moderation", `You received a warning from the moderators. Reason: ${reason}`, { actionId });
      return { ok: true };
    }

    case "mute": case "suspend": {
      const fm = await loadTarget(actor, input.memberId);
      const reason = requireReason(input);
      const max = action === "mute" ? MOD_LIMITS.muteDays : isAdmin ? MOD_LIMITS.suspendDays : MOD_LIMITS.moderatorSuspendDays;
      const days = wholeDays(input.days, max);
      const end = now + days * DAY;
      await setMemberColumn(fm.member_id, action === "mute" ? "muted_until" : "suspended_until", end);
      await resolveReports(actor, "member", fm.member_id, "actioned", action === "mute" ? `Muted ${days} days` : `Suspended ${days} days`);
      const actionId = await logAction(actor, { action, targetType: "member", targetId: fm.member_id, memberId: fm.member_id, reason, detail: { days } });
      await tellMember(fm.member_id, "moderation", action === "mute"
        ? `You can't post, react or send messages until ${until(end)}. Reason: ${reason}`
        : `Your forum access is suspended until ${until(end)}. Reason: ${reason}`, { actionId });
      return { ok: true };
    }

    case "unmute": case "unsuspend": {
      const fm = await loadTarget(actor, input.memberId);
      await setMemberColumn(fm.member_id, action === "unmute" ? "muted_until" : "suspended_until", null);
      await logAction(actor, { action, targetType: "member", targetId: fm.member_id, memberId: fm.member_id });
      return { ok: true };
    }

    case "ban": case "unban": {
      adminOnly();
      const fm = await loadTarget(actor, input.memberId);
      if (action === "ban") {
        const reason = requireReason(input);
        await setMemberColumn(fm.member_id, "status", "banned");
        await resolveReports(actor, "member", fm.member_id, "actioned", "Banned");
        const actionId = await logAction(actor, { action, targetType: "member", targetId: fm.member_id, memberId: fm.member_id, reason });
        await tellMember(fm.member_id, "moderation", `Your forum access has been removed. Reason: ${reason}`, { actionId });
      } else {
        await setMemberColumn(fm.member_id, "status", "active");
        await logAction(actor, { action, targetType: "member", targetId: fm.member_id, memberId: fm.member_id });
      }
      return { ok: true };
    }

    case "approve": {
      const fm = await loadTarget(actor, input.memberId);
      if (fm.status !== "pending") throw new ForumError("This member isn't waiting for approval.");
      await setMemberColumn(fm.member_id, "status", "active");
      await logAction(actor, { action, targetType: "member", targetId: fm.member_id, memberId: fm.member_id });
      await tellMember(fm.member_id, "approved", "Welcome! A moderator approved your forum membership. You can post now.");
      return { ok: true };
    }

    case "clearHandle": {
      const fm = await loadTarget(actor, input.memberId);
      const reason = requireReason(input);
      await db.prepare("UPDATE forum_member SET handle = NULL, handle_changed_at = NULL WHERE member_id = ?1").bind(fm.member_id).run();
      const actionId = await logAction(actor, { action, targetType: "member", targetId: fm.member_id, memberId: fm.member_id, reason, detail: { handle: fm.handle } });
      await tellMember(fm.member_id, "moderation", `A moderator asked you to pick a new forum name. Reason: ${reason}`, { actionId });
      return { ok: true };
    }

    case "setRole": {
      adminOnly();
      const role = String(input.role ?? "") as Role;
      if (!["member", "moderator", "admin"].includes(role)) throw new ForumError("Choose a role.");
      if (role === "admin" && actor.kind !== "admin") throw new ForumError("Only the admin console can make forum admins.", 403);
      if (typeof input.memberId !== "string") throw new ForumError("Choose a member.");
      await ensureForumMember(input.memberId);
      const fm = await loadTarget(actor, input.memberId);
      await db.prepare("UPDATE forum_member SET role = ?2 WHERE member_id = ?1").bind(fm.member_id, role).run();
      await logAction(actor, { action, targetType: "member", targetId: fm.member_id, memberId: fm.member_id, detail: { from: fm.role, to: role } });
      if (role !== "member") await tellMember(fm.member_id, "role", `You're now a forum ${role}. Thank you for helping run the community.`);
      return { ok: true };
    }

    case "setTrust": {
      adminOnly();
      const fm = await loadTarget(actor, input.memberId);
      const level = input.level === null || input.level === "auto" ? null : Number(input.level);
      if (level !== null && (!Number.isInteger(level) || level < 0 || level > 3)) throw new ForumError("Choose a trust level from 0 to 3.");
      await db.prepare("UPDATE forum_member SET trust_override = ?2, leader_confirmed = CASE WHEN ?2 = 3 THEN 1 ELSE leader_confirmed END WHERE member_id = ?1").bind(fm.member_id, level).run();
      await logAction(actor, { action, targetType: "member", targetId: fm.member_id, memberId: fm.member_id, detail: { level: level === null ? "automatic" : TRUST_NAMES[level] } });
      return { ok: true };
    }

    case "confirmLeader": {
      adminOnly();
      const fm = await loadTarget(actor, input.memberId);
      await db.prepare("UPDATE forum_member SET leader_confirmed = ?2 WHERE member_id = ?1").bind(fm.member_id, input.on === false ? 0 : 1).run();
      await logAction(actor, { action, targetType: "member", targetId: fm.member_id, memberId: fm.member_id, detail: { on: input.on !== false } });
      return { ok: true };
    }

    case "setBadges": {
      adminOnly();
      const fm = await loadTarget(actor, input.memberId);
      const verified = input.verifiedTitle === undefined ? fm.verified_title : (cleanLine(input.verifiedTitle).slice(0, 100) || null);
      const founding = input.founding === undefined ? fm.founding : input.founding === true ? 1 : 0;
      await db.prepare("UPDATE forum_member SET verified_title = ?2, founding = ?3 WHERE member_id = ?1").bind(fm.member_id, verified, founding).run();
      await logAction(actor, { action, targetType: "member", targetId: fm.member_id, memberId: fm.member_id, detail: { verified, founding: !!founding } });
      return { ok: true };
    }

    case "adjustPoints": {
      adminOnly();
      const fm = await loadTarget(actor, input.memberId);
      const amount = Number(input.amount);
      if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 1000) throw new ForumError("Give a whole number of points from -1000 to 1000.");
      const note = requireReason(input);
      await adjustment(db, fm.member_id, amount, note).run();
      await logAction(actor, { action, targetType: "member", targetId: fm.member_id, memberId: fm.member_id, reason: note, detail: { amount } });
      await recount([fm.member_id]);
      return { ok: true };
    }

    case "revisions": {
      const { post } = await loadPost(input.postId);
      const { results } = await db.prepare("SELECT title, body, created_at FROM forum_post_revision WHERE post_id = ?1 ORDER BY id DESC LIMIT 50").bind(post.id).all<{ title: string | null; body: string; created_at: number }>();
      return { revisions: results.map(r => ({ title: r.title, body: r.body, replacedAt: r.created_at })), current: post.body };
    }

    case "decideAppeal": {
      const appeal = await db.prepare(
        "SELECT a.*, l.action AS l_action, l.actor AS l_actor, l.target_id AS l_target_id, l.member_id AS l_member_id FROM forum_appeal a JOIN forum_mod_log l ON l.id = a.action_id WHERE a.id = ?1",
      ).bind(Number(input.appealId)).first<{ id: number; status: string; member_id: string; l_action: string; l_actor: string; l_target_id: string | null; l_member_id: string | null }>();
      if (!appeal) throw new ForumError("That appeal doesn't exist.", 404);
      if (appeal.status !== "open") throw new ForumError("This appeal was already decided.");
      if (actor.kind === "member" && appeal.l_actor === actor.viewer.memberId) throw new ForumError("A different moderator has to decide an appeal about your own decision.", 403);
      const decision = input.decision === "overturn" ? "overturned" : input.decision === "uphold" ? "upheld" : null;
      if (!decision) throw new ForumError("Choose to keep or reverse the decision.");
      const note = cleanLine(input.note).slice(0, 300);
      if (decision === "overturned") {
        switch (appeal.l_action) {
          case "hidePost": if (appeal.l_target_id) await restorePost(actor, appeal.l_target_id).catch(() => undefined); break;
          case "hideTopic": if (appeal.l_target_id) await restoreTopic(actor, appeal.l_target_id).catch(() => undefined); break;
          case "hideMessage": if (appeal.l_target_id) await db.prepare("UPDATE forum_message SET status = 'visible' WHERE id = ?1").bind(Number(appeal.l_target_id)).run(); break;
          case "warn": if (appeal.l_member_id) await setMemberColumn(appeal.l_member_id, "last_warning_at", null); break;
          case "mute": if (appeal.l_member_id) await setMemberColumn(appeal.l_member_id, "muted_until", null); break;
          case "suspend": if (appeal.l_member_id) await setMemberColumn(appeal.l_member_id, "suspended_until", null); break;
          case "ban": if (appeal.l_member_id) await setMemberColumn(appeal.l_member_id, "status", "active"); break;
          default: break;
        }
      }
      await db.prepare("UPDATE forum_appeal SET status = ?2, decided_by = ?3, decision_note = ?4, decided_at = ?5 WHERE id = ?1")
        .bind(appeal.id, decision, actorName(actor), note || null, now).run();
      await logAction(actor, { action: "decideAppeal", targetType: "appeal", targetId: appeal.id, memberId: appeal.member_id, reason: note || null, detail: { decision, original: appeal.l_action } });
      await tellMember(appeal.member_id, "appeal", decision === "overturned"
        ? `Your appeal was accepted and the decision reversed.${note ? ` ${note}` : ""}`
        : `Your appeal was reviewed and the decision stands.${note ? ` ${note}` : ""}`);
      return { ok: true };
    }

    default:
      throw new ForumError("Unknown action.");
  }
}

// ── Admin console ────────────────────────────────────────────────────────────

export async function adminOverview(settings: ForumSettings) {
  const db = await forumDb();
  const [cats, counts] = await db.batch([
    db.prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM forum_topic t WHERE t.category_id = c.id AND t.status = 'visible') AS topics,
         (SELECT COUNT(*) FROM forum_category_access a WHERE a.category_id = c.id AND (a.expires_at IS NULL OR a.expires_at > ?1)) AS grants
       FROM forum_category c ORDER BY c.position, c.id`,
    ).bind(nowSeconds()),
    db.prepare(
      `SELECT (SELECT COUNT(*) FROM forum_member WHERE joined_at IS NOT NULL) AS members,
         (SELECT COUNT(*) FROM forum_member WHERE status = 'pending' AND joined_at IS NOT NULL) AS pending,
         (SELECT COUNT(*) FROM forum_member WHERE role != 'member') AS staff,
         (SELECT COUNT(*) FROM forum_report WHERE status = 'open') AS reports,
         (SELECT COUNT(*) FROM forum_appeal WHERE status = 'open') AS appeals,
         (SELECT COUNT(*) FROM forum_topic WHERE status = 'visible') AS topics,
         (SELECT COUNT(*) FROM forum_post WHERE status = 'visible') AS posts`,
    ),
  ]);
  return {
    settings,
    categories: (cats.results as (CategoryRow & { topics: number; grants: number })[]).map(c => ({
      id: c.id, slug: c.slug, name: c.name, description: c.description, group: c.grp, position: c.position, program: c.program,
      readAccess: c.read_access, postAccess: c.post_access, archived: !!c.archived, topics: Number(c.topics), grants: Number(c.grants),
    })),
    counts: (counts.results?.[0] ?? {}) as Record<string, number>,
  };
}

export async function adminPeople(settings: ForumSettings) {
  const now = nowSeconds();
  const { results } = await (await forumDb()).prepare(
    `SELECT fm.*, m.email, m.status AS account_status FROM forum_member fm JOIN member m ON m.id = fm.member_id
     ORDER BY CASE fm.role WHEN 'admin' THEN 0 WHEN 'moderator' THEN 1 ELSE 2 END, fm.points DESC, fm.created_at LIMIT 1000`,
  ).all<ForumMemberRow & { email: string; account_status: string }>();
  return {
    people: results.map(r => {
      const trust = trustOfRow(r, settings, now);
      return {
        memberId: r.member_id, email: r.email, handle: r.handle, role: roleOf(r.role), status: r.status, accountStatus: r.account_status,
        standing: standingOf({ status: r.status, mutedUntil: r.muted_until, suspendedUntil: r.suspended_until }, now),
        trust, rank: TRUST_NAMES[trust], trustOverride: r.trust_override, leaderConfirmed: !!r.leader_confirmed,
        points: r.points, posts: r.post_count, joinedAt: r.joined_at, mutedUntil: r.muted_until, suspendedUntil: r.suspended_until,
        verifiedTitle: r.verified_title, founding: !!r.founding, lastWarningAt: r.last_warning_at,
      };
    }),
  };
}

/** An account by email, for giving a role or category access before (or after) they join the forum. */
export async function memberIdByEmail(email: unknown): Promise<string> {
  const address = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!address.includes("@")) throw new ForumError("Enter the member's email address.");
  const row = await (await forumDb()).prepare("SELECT id FROM member WHERE email = ?1").bind(address).first<{ id: string }>();
  if (!row) throw new ForumError("No account uses that email yet. Ask them to sign in once at sanctionnews.com/account.", 404);
  return row.id;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

export async function saveCategory(actor: StaffActor, input: Record<string, unknown>) {
  const db = await forumDb();
  const id = input.id === undefined || input.id === null ? null : Number(input.id);
  const slug = String(input.slug ?? "").trim().toLowerCase();
  const name = cleanLine(input.name);
  const description = cleanLine(input.description).slice(0, 200);
  const group = cleanLine(input.group).slice(0, 40) || "Community";
  const position = Number(input.position ?? 0);
  const readAccess = String(input.readAccess ?? "everyone");
  const postAccess = String(input.postAccess ?? "members");
  if (!SLUG_RE.test(slug)) throw new ForumError("The web address part needs 3 to 40 lower-case letters, numbers or dashes.");
  if (name.length < 2 || name.length > 60) throw new ForumError("Category names are 2 to 60 characters long.");
  if (!Number.isInteger(position) || position < 0 || position > 100000) throw new ForumError("Order must be a whole number.");
  if (!["everyone", "members", "granted", "staff"].includes(readAccess)) throw new ForumError("Choose who can read it.");
  if (!["members", "staff"].includes(postAccess)) throw new ForumError("Choose who can post.");
  const archived = input.archived === true ? 1 : 0;
  try {
    if (id === null) {
      await db.prepare(
        "INSERT INTO forum_category (slug, name, description, grp, position, read_access, post_access, archived, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
      ).bind(slug, name, description, group, position, readAccess, postAccess, archived, nowSeconds()).run();
    } else {
      const res = await db.prepare(
        "UPDATE forum_category SET slug = ?2, name = ?3, description = ?4, grp = ?5, position = ?6, read_access = ?7, post_access = ?8, archived = ?9 WHERE id = ?1",
      ).bind(id, slug, name, description, group, position, readAccess, postAccess, archived).run();
      if (!res.meta.changes) throw new ForumError("That category doesn't exist.", 404);
    }
  } catch (error) {
    if (/UNIQUE/i.test(String(error))) throw new ForumError("Another category already uses that web address.");
    throw error;
  }
  await logAction(actor, { action: id === null ? "createCategory" : "updateCategory", targetType: "category", targetId: slug, detail: { name, readAccess, postAccess, archived: !!archived } });
  return { ok: true };
}

export async function categoryGrants(categoryId: unknown) {
  const { results } = await (await forumDb()).prepare(
    `SELECT a.member_id, a.expires_at, a.granted_by, a.created_at, m.email, fm.handle FROM forum_category_access a
     JOIN member m ON m.id = a.member_id LEFT JOIN forum_member fm ON fm.member_id = a.member_id
     WHERE a.category_id = ?1 ORDER BY a.created_at DESC`,
  ).bind(Number(categoryId)).all<{ member_id: string; expires_at: number | null; granted_by: string; created_at: number; email: string; handle: string | null }>();
  return { grants: results.map(r => ({ memberId: r.member_id, email: r.email, handle: r.handle, expiresAt: r.expires_at, grantedBy: r.granted_by, createdAt: r.created_at })) };
}

export async function grantAccess(actor: StaffActor, input: Record<string, unknown>) {
  const category = await categoryById(Number(input.categoryId));
  if (!category) throw new ForumError("That category doesn't exist.", 404);
  const memberId = typeof input.memberId === "string" && input.memberId ? input.memberId : await memberIdByEmail(input.email);
  const days = input.days === null || input.days === undefined || input.days === "" ? null : wholeDays(input.days, 3650);
  const now = nowSeconds();
  await (await forumDb()).prepare(
    `INSERT INTO forum_category_access (category_id, member_id, expires_at, granted_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT (category_id, member_id) DO UPDATE SET expires_at = excluded.expires_at, granted_by = excluded.granted_by, created_at = excluded.created_at`,
  ).bind(category.id, memberId, days ? now + days * DAY : null, actorName(actor), now).run();
  await logAction(actor, { action: "grantAccess", targetType: "category", targetId: category.slug, memberId, detail: { days } });
  return { ok: true };
}

export async function revokeAccess(actor: StaffActor, input: Record<string, unknown>) {
  const category = await categoryById(Number(input.categoryId));
  if (!category || typeof input.memberId !== "string") throw new ForumError("Choose the access to remove.");
  await (await forumDb()).prepare("DELETE FROM forum_category_access WHERE category_id = ?1 AND member_id = ?2").bind(category.id, input.memberId).run();
  await logAction(actor, { action: "revokeAccess", targetType: "category", targetId: category.slug, memberId: input.memberId });
  return { ok: true };
}

/** Lets an account into the forum ahead of time: when they join under "approval", they skip the queue. */
export async function preapprove(actor: StaffActor, email: unknown) {
  const memberId = await memberIdByEmail(email);
  await ensureForumMember(memberId);
  const db = await forumDb();
  await db.prepare("UPDATE forum_member SET status = 'active' WHERE member_id = ?1 AND status = 'pending'").bind(memberId).run();
  await logAction(actor, { action: "preapprove", targetType: "member", targetId: memberId, memberId });
  return { ok: true, memberId };
}

/** Open reports, appeals and approvals, for the staff badge. */
export async function staffCounts(): Promise<number> {
  const row = await (await forumDb()).prepare(
    `SELECT (SELECT COUNT(DISTINCT target_type || ':' || target_id) FROM forum_report WHERE status = 'open')
       + (SELECT COUNT(*) FROM forum_appeal WHERE status = 'open')
       + (SELECT COUNT(*) FROM forum_member WHERE status = 'pending' AND joined_at IS NOT NULL) AS n`,
  ).first<{ n: number }>();
  return Number(row?.n ?? 0);
}
