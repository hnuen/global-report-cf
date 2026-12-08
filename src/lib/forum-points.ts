/**
 * Ranking points: a ledger (forum_points) so every award can be traced,
 * capped per day, voided while a moderator has the post hidden, and summed
 * for weekly, monthly and all-time leaderboards. Server-only.
 *
 * Points come mostly from other members: Helpful and Insightful reactions
 * (+2, 20 a day), an accepted answer (+15), someone else replying (+1, 5 a
 * day); a post removed by a moderator costs 10. Reactions and replies to
 * yourself earn nothing.
 */
import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { cappedAward, periodStart, POINTS, reactionEarnsPoints, startOfDay, TRUST_NAMES } from "./forum-rules.ts";
import {
  AUTHOR_SQL, authorFromRow, categoryBySlug, canReadCategory, ForumError, forumDb, grantedCategoryIds, nowSeconds,
  type AuthorView, type Viewer,
} from "./forum-store.ts";

export interface PostRef { id: number; author_id: string | null; topic_id: number; category_id: number }

async function todaysPoints(db: D1Database, memberId: string, kind: string, now: number): Promise<number> {
  const row = await db.prepare(
    "SELECT COALESCE(SUM(amount), 0) AS total FROM forum_points WHERE member_id = ?1 AND kind = ?2 AND voided = 0 AND created_at >= ?3",
  ).bind(memberId, kind, startOfDay(now)).first<{ total: number }>();
  return Number(row?.total ?? 0);
}

function insertPoints(db: D1Database, p: {
  memberId: string; amount: number; kind: string; post?: PostRef | null; giverId?: string | null; ref?: string | null; note?: string | null; now: number;
}): D1PreparedStatement {
  return db.prepare(
    "INSERT INTO forum_points (member_id, amount, kind, post_id, topic_id, category_id, giver_id, ref, note, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
  ).bind(p.memberId, p.amount, p.kind, p.post?.id ?? null, p.post?.topic_id ?? null, p.post?.category_id ?? null,
    p.giverId ?? null, p.ref ?? null, p.note?.slice(0, 300) ?? null, p.now);
}

/** +2 to the author when an eligible member reacts, up to 20 a day. */
export async function awardReaction(giver: Viewer, post: PostRef, kind: string): Promise<void> {
  if (!post.author_id || post.author_id === giver.memberId) return;
  const now = nowSeconds();
  if (!reactionEarnsPoints({ trust: giver.trust, joinedAt: giver.fm?.joined_at ?? null, staff: giver.staff }, now)) return;
  const db = await forumDb();
  const amount = cappedAward(POINTS.reaction, await todaysPoints(db, post.author_id, "reaction", now), POINTS.reactionDailyCap);
  if (amount > 0) await insertPoints(db, { memberId: post.author_id, amount, kind: "reaction", post, giverId: giver.memberId, ref: kind, now }).run();
}

export async function revokeReaction(giverId: string, postId: number, kind: string): Promise<void> {
  await (await forumDb()).prepare(
    "DELETE FROM forum_points WHERE kind = 'reaction' AND post_id = ?1 AND giver_id = ?2 AND ref = ?3",
  ).bind(postId, giverId, kind).run();
}

/** +1 to the member whose topic or post was answered by someone else, up to 5 a day. */
export async function awardReplied(targetId: string | null, replierId: string, reply: PostRef): Promise<void> {
  if (!targetId || targetId === replierId) return;
  const now = nowSeconds();
  const db = await forumDb();
  const amount = cappedAward(POINTS.replied, await todaysPoints(db, targetId, "replied", now), POINTS.repliedDailyCap);
  if (amount > 0) await insertPoints(db, { memberId: targetId, amount, kind: "replied", post: reply, giverId: replierId, now }).run();
}

/** Moves the +15 to the new accepted answer. Accepting your own reply earns nothing. */
export async function setAnswerPoints(topic: { id: number; author_id: string | null }, answer: PostRef | null, actorId: string | null): Promise<void> {
  const db = await forumDb();
  const statements = [db.prepare("DELETE FROM forum_points WHERE kind = 'answer' AND topic_id = ?1").bind(topic.id)];
  if (answer?.author_id && answer.author_id !== topic.author_id) {
    statements.push(insertPoints(db, { memberId: answer.author_id, amount: POINTS.answer, kind: "answer", post: answer, giverId: actorId, now: nowSeconds() }));
  }
  await db.batch(statements);
}

/** Points a post earned stop counting while it is hidden or deleted, and count again if restored. */
export function voidPostPoints(db: D1Database, postId: number, voided: boolean): D1PreparedStatement {
  return db.prepare("UPDATE forum_points SET voided = ?2 WHERE post_id = ?1 AND kind IN ('reaction', 'answer', 'replied')").bind(postId, voided ? 1 : 0);
}

/** −10 while a moderator has the post removed. */
export function removalPenalty(db: D1Database, post: PostRef, on: boolean, actorId: string): D1PreparedStatement | null {
  if (!post.author_id) return null;
  return on
    ? insertPoints(db, { memberId: post.author_id, amount: POINTS.removed, kind: "removed", post, giverId: actorId === "admin" ? null : actorId, now: nowSeconds() })
    : db.prepare("DELETE FROM forum_points WHERE kind = 'removed' AND post_id = ?1").bind(post.id);
}

export function adjustment(db: D1Database, memberId: string, amount: number, note: string): D1PreparedStatement {
  return insertPoints(db, { memberId, amount, kind: "adjust", note, now: nowSeconds() });
}

// ── Leaderboards ─────────────────────────────────────────────────────────────

export type Period = "week" | "month" | "all";

export interface LeaderRow { position: number; author: AuthorView; points: number }

export async function leaderboard(v: Viewer, period: Period, categorySlug: string | null): Promise<{
  period: Period; category: { slug: string; name: string } | null; since: number; rows: LeaderRow[];
  you: { position: number | null; points: number } | null;
}> {
  if (!v.canRead) throw new ForumError("Sign in to see the forum.", 401);
  const now = nowSeconds();
  const since = periodStart(period, now);
  let categoryId: number | null = null;
  let category: { slug: string; name: string } | null = null;
  if (categorySlug) {
    const c = await categoryBySlug(categorySlug);
    if (!c || !canReadCategory(v, c, await grantedCategoryIds(v.memberId))) throw new ForumError("That category doesn't exist.", 404);
    categoryId = c.id;
    category = { slug: c.slug, name: c.name };
  }
  const db = await forumDb();
  // Staff are left out, and members can hide themselves.
  const { results } = await db.prepare(
    `SELECT p.member_id, SUM(p.amount) AS total, ${AUTHOR_SQL}
     FROM forum_points p JOIN forum_member fm ON fm.member_id = p.member_id
     WHERE p.voided = 0 AND p.created_at >= ?1 AND (?2 IS NULL OR p.category_id = ?2)
       AND fm.role = 'member' AND fm.hide_from_board = 0 AND fm.status != 'banned' AND fm.joined_at IS NOT NULL
     GROUP BY p.member_id HAVING total > 0 ORDER BY total DESC, fm.joined_at ASC LIMIT 25`,
  ).bind(since, categoryId).all<Record<string, unknown>>();
  const rows = results.map((r, i) => ({ position: i + 1, author: authorFromRow(r, v.settings, now), points: Number(r.total) }));

  let you: { position: number | null; points: number } | null = null;
  if (v.joined && v.memberId && v.role === "member") {
    const mine = await db.prepare(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM forum_points WHERE member_id = ?1 AND voided = 0 AND created_at >= ?2 AND (?3 IS NULL OR category_id = ?3)",
    ).bind(v.memberId, since, categoryId).first<{ total: number }>();
    const points = Number(mine?.total ?? 0);
    let position: number | null = null;
    if (points > 0 && !v.fm?.hide_from_board) {
      const ahead = await db.prepare(
        `SELECT COUNT(*) AS n FROM (SELECT p.member_id, SUM(p.amount) AS total FROM forum_points p JOIN forum_member fm ON fm.member_id = p.member_id
          WHERE p.voided = 0 AND p.created_at >= ?1 AND (?2 IS NULL OR p.category_id = ?2)
            AND fm.role = 'member' AND fm.hide_from_board = 0 AND fm.status != 'banned' AND fm.joined_at IS NOT NULL
          GROUP BY p.member_id HAVING total > ?3)`,
      ).bind(since, categoryId, points).first<{ n: number }>();
      position = Number(ahead?.n ?? 0) + 1;
    }
    you = { position, points };
  }
  return { period, category, since, rows, you };
}

// ── Facts for badges on a profile ────────────────────────────────────────────

export async function badgeFacts(memberId: string): Promise<{ answers: number; reactionsReceived: number; specialistIn: string[]; topics: number }> {
  const db = await forumDb();
  const [answers, reactions, specialist, topics] = await db.batch([
    db.prepare(
      "SELECT COUNT(*) AS n FROM forum_topic t JOIN forum_post p ON p.id = t.answer_post_id WHERE p.author_id = ?1 AND p.status = 'visible' AND t.status = 'visible' AND (t.author_id IS NULL OR t.author_id != ?1)",
    ).bind(memberId),
    db.prepare(
      "SELECT COUNT(*) AS n FROM forum_reaction r JOIN forum_post p ON p.id = r.post_id WHERE p.author_id = ?1 AND p.status = 'visible' AND r.member_id != ?1",
    ).bind(memberId),
    db.prepare(
      `SELECT c.name AS name, COUNT(*) AS n FROM forum_topic t JOIN forum_post p ON p.id = t.answer_post_id JOIN forum_category c ON c.id = t.category_id
       WHERE p.author_id = ?1 AND p.status = 'visible' AND t.status = 'visible' AND c.program IS NOT NULL AND (t.author_id IS NULL OR t.author_id != ?1)
       GROUP BY c.id HAVING n >= 25`,
    ).bind(memberId),
    db.prepare("SELECT COUNT(*) AS n FROM forum_topic WHERE author_id = ?1 AND status = 'visible'").bind(memberId),
  ]);
  const first = (r: { results?: unknown[] }) => Number((r.results?.[0] as { n?: number } | undefined)?.n ?? 0);
  return {
    answers: first(answers),
    reactionsReceived: first(reactions),
    specialistIn: (specialist.results as { name: string }[]).map(r => r.name),
    topics: first(topics),
  };
}

export const rankName = (trust: number) => TRUST_NAMES[Math.max(0, Math.min(3, trust))];
