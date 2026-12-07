/**
 * Forum content: categories, topics, replies, reactions, accepted answers,
 * following, search, member profiles, notifications and joining. Every read
 * checks the category's access rule; every write checks the member's
 * standing, the posting limits and the word and link filters. Server-only.
 */
import type { D1Database } from "@cloudflare/workers-types";
import { mentionsIn, plainText } from "./forum-markup.ts";
import {
  badgesFor, blockedDomainIn, canEditOwnPost, cleanLine, cleanText, findListedWord, FREE_EDIT_SECONDS, linkCount, LIMITS,
  TRUST_NAMES, TRUST_UNLOCKS, validateHandle, type ForumSettings,
} from "./forum-rules.ts";
import { awardReaction, awardReplied, badgeFacts, revokeReaction, setAnswerPoints, voidPostPoints, type PostRef } from "./forum-points.ts";
import {
  AUTHOR_SQL, authorFromRow, canPostInCategory, canReadCategory, categoryById, categoryBySlug, ForumError, forumDb,
  forumMemberByHandle, grantedCategoryIds, memberCanReadCategory, notificationStatement, nowSeconds, readableCategories,
  recount, requireActive, roleOf, trustOfRow, type CategoryRow, type ForumMemberRow, type Viewer,
} from "./forum-store.ts";
import { checkRateLimit } from "./rate-limit.ts";

export const TOPICS_PER_PAGE = 25;
export const POSTS_PER_PAGE = 20;

const json = (ids: (number | string)[]) => JSON.stringify(ids);
const page = (n: unknown) => Math.max(1, Math.min(10000, Math.floor(Number(n) || 1)));

// ── Categories ───────────────────────────────────────────────────────────────

export interface CategoryView {
  slug: string; name: string; description: string; group: string; program: string | null;
  readAccess: CategoryRow["read_access"]; postAccess: CategoryRow["post_access"]; archived: boolean;
  topics: number; posts: number; lastPostAt: number | null; lastTopic: { id: number; title: string } | null;
  canPost: boolean;
}

function categoryView(c: CategoryRow, v: Viewer, grants: Set<number>, stats?: { topics: number; posts: number; last: number | null; lastTopic: { id: number; title: string } | null }): CategoryView {
  return {
    slug: c.slug, name: c.name, description: c.description, group: c.grp, program: c.program,
    readAccess: c.read_access, postAccess: c.post_access, archived: !!c.archived,
    topics: stats?.topics ?? 0, posts: stats?.posts ?? 0, lastPostAt: stats?.last ?? null, lastTopic: stats?.lastTopic ?? null,
    canPost: canPostInCategory(v, c, grants),
  };
}

export interface TopicSummary {
  id: number; title: string; category: { slug: string; name: string };
  author: ReturnType<typeof authorFromRow>; createdAt: number; lastPostAt: number; lastAuthor: string | null;
  replies: number; views: number; pinned: boolean; locked: boolean; answered: boolean; status: string;
}

const TOPIC_SELECT = `SELECT t.*, c.slug AS c_slug, c.name AS c_name, ${AUTHOR_SQL}, lf.handle AS l_handle,
  (SELECT COUNT(*) FROM forum_post p WHERE p.topic_id = t.id AND p.status = 'visible') AS visible_posts
  FROM forum_topic t
  JOIN forum_category c ON c.id = t.category_id
  LEFT JOIN forum_member fm ON fm.member_id = t.author_id
  LEFT JOIN forum_member lf ON lf.member_id = t.last_author_id`;

function topicSummary(r: Record<string, unknown>, settings: ForumSettings, now: number): TopicSummary {
  return {
    id: Number(r.id), title: String(r.title), category: { slug: String(r.c_slug), name: String(r.c_name) },
    author: authorFromRow(r, settings, now), createdAt: Number(r.created_at), lastPostAt: Number(r.last_post_at),
    lastAuthor: (r.l_handle as string | null) ?? null, replies: Math.max(0, Number(r.visible_posts ?? 1) - 1),
    views: Number(r.view_count ?? 0), pinned: !!r.pinned, locked: !!r.locked, answered: !!r.answer_post_id, status: String(r.status),
  };
}

export async function forumHome(v: Viewer) {
  if (!v.canRead) throw new ForumError(v.visible ? "Sign in to read the forum." : "The forum isn't open.", v.visible ? 401 : 404);
  const db = await forumDb();
  const now = nowSeconds();
  const { categories, grants, ids } = await readableCategories(v);
  const listed = categories.filter(c => !c.archived);
  if (!ids.length) return { groups: [], latest: [] as TopicSummary[] };
  const [statsRes, lastRes, latestRes] = await db.batch([
    db.prepare(
      `SELECT t.category_id AS id, COUNT(*) AS topics, MAX(t.last_post_at) AS last,
        (SELECT COUNT(*) FROM forum_post p JOIN forum_topic t2 ON t2.id = p.topic_id WHERE t2.category_id = t.category_id AND t2.status = 'visible' AND p.status = 'visible') AS posts
       FROM forum_topic t WHERE t.status = 'visible' AND t.category_id IN (SELECT value FROM json_each(?1)) GROUP BY t.category_id`,
    ).bind(json(ids)),
    db.prepare(
      `SELECT t.id, t.title, t.category_id FROM forum_topic t
       WHERE t.status = 'visible' AND t.category_id IN (SELECT value FROM json_each(?1))
         AND t.id = (SELECT t3.id FROM forum_topic t3 WHERE t3.category_id = t.category_id AND t3.status = 'visible' ORDER BY t3.last_post_at DESC LIMIT 1)`,
    ).bind(json(ids)),
    db.prepare(`${TOPIC_SELECT} WHERE t.status = 'visible' AND t.category_id IN (SELECT value FROM json_each(?1)) ORDER BY t.last_post_at DESC LIMIT 10`).bind(json(ids)),
  ]);
  const stats = new Map((statsRes.results as { id: number; topics: number; posts: number; last: number }[]).map(r => [r.id, r]));
  const last = new Map((lastRes.results as { id: number; title: string; category_id: number }[]).map(r => [r.category_id, r]));
  const groups: { name: string; categories: CategoryView[] }[] = [];
  for (const c of listed) {
    const s = stats.get(c.id);
    const lt = last.get(c.id);
    const view = categoryView(c, v, grants, { topics: Number(s?.topics ?? 0), posts: Number(s?.posts ?? 0), last: s?.last ?? null, lastTopic: lt ? { id: lt.id, title: lt.title } : null });
    const group = groups.find(g => g.name === c.grp);
    if (group) group.categories.push(view);
    else groups.push({ name: c.grp, categories: [view] });
  }
  return { groups, latest: (latestRes.results as Record<string, unknown>[]).map(r => topicSummary(r, v.settings, now)) };
}

async function readableCategory(v: Viewer, slug: string): Promise<{ category: CategoryRow; grants: Set<number> }> {
  if (!v.canRead) throw new ForumError(v.visible ? "Sign in to read the forum." : "The forum isn't open.", v.visible ? 401 : 404);
  const category = await categoryBySlug(slug);
  const grants = await grantedCategoryIds(v.memberId);
  if (!category || !canReadCategory(v, category, grants)) throw new ForumError("That category doesn't exist or isn't open to you.", 404);
  return { category, grants };
}

/** Why this viewer can't start a topic here, or null. */
function startTopicBlocker(v: Viewer, c: CategoryRow, grants: Set<number>): string | null {
  if (c.archived) return "This category is archived.";
  if (c.post_access === "staff" && !v.staff) return "Only the forum team posts here.";
  if (!v.active) {
    if (!v.signedIn) return "Sign in to start a topic.";
    if (!v.joined) return "Pick a forum name to start a topic.";
    return "You can't post right now.";
  }
  if (!canPostInCategory(v, c, grants)) return "You can't post in this category.";
  if (!v.staff && v.trust < v.settings.topicTrust) {
    return `Starting topics opens at the ${TRUST_NAMES[v.settings.topicTrust]} trust level. Until then you can reply to topics.`;
  }
  return null;
}

export async function listTopics(v: Viewer, slug: string, pageNumber: unknown) {
  const { category, grants } = await readableCategory(v, slug);
  const db = await forumDb();
  const now = nowSeconds();
  const p = page(pageNumber);
  const statuses = v.staff ? ["visible", "hidden", "deleted"] : ["visible"];
  const [countRes, rowsRes] = await db.batch([
    db.prepare("SELECT COUNT(*) AS n FROM forum_topic t WHERE t.category_id = ?1 AND t.status IN (SELECT value FROM json_each(?2))").bind(category.id, json(statuses)),
    db.prepare(`${TOPIC_SELECT} WHERE t.category_id = ?1 AND t.status IN (SELECT value FROM json_each(?2)) ORDER BY t.pinned DESC, t.last_post_at DESC LIMIT ?3 OFFSET ?4`)
      .bind(category.id, json(statuses), TOPICS_PER_PAGE, (p - 1) * TOPICS_PER_PAGE),
  ]);
  const total = Number((countRes.results?.[0] as { n: number } | undefined)?.n ?? 0);
  const blocker = startTopicBlocker(v, category, grants);
  return {
    category: categoryView(category, v, grants),
    topics: (rowsRes.results as Record<string, unknown>[]).map(r => topicSummary(r, v.settings, now)),
    page: p, pages: Math.max(1, Math.ceil(total / TOPICS_PER_PAGE)), total,
    canStart: !blocker, startBlocker: blocker,
  };
}

/** Categories the viewer may start a topic in, for the new-topic form. */
export async function postableCategories(v: Viewer) {
  const { categories, grants } = await readableCategories(v);
  return categories.filter(c => !startTopicBlocker(v, c, grants)).map(c => ({ slug: c.slug, name: c.name, group: c.grp }));
}

// ── Topics and posts ─────────────────────────────────────────────────────────

interface TopicRow {
  id: number; category_id: number; author_id: string | null; title: string; status: string; pinned: number; locked: number;
  first_post_id: number | null; answer_post_id: number | null; view_count: number; last_post_at: number; last_author_id: string | null; created_at: number;
}

interface PostRow {
  id: number; topic_id: number; author_id: string | null; body: string; reply_to_id: number | null; status: string;
  hidden_reason: string | null; created_at: number; edited_at: number | null; edit_count: number;
}

async function topicWithAccess(v: Viewer, topicId: number): Promise<{ topic: TopicRow; category: CategoryRow; grants: Set<number> }> {
  if (!v.canRead) throw new ForumError(v.visible ? "Sign in to read the forum." : "The forum isn't open.", v.visible ? 401 : 404);
  const topic = await (await forumDb()).prepare("SELECT * FROM forum_topic WHERE id = ?1").bind(topicId).first<TopicRow>();
  const category = topic ? await categoryById(topic.category_id) : null;
  const grants = await grantedCategoryIds(v.memberId);
  if (!topic || !category || !canReadCategory(v, category, grants) || (topic.status !== "visible" && !v.staff)) {
    throw new ForumError("That topic doesn't exist or was removed.", 404);
  }
  return { topic, category, grants };
}

const isFirstPost = (topic: TopicRow, postId: number) => topic.first_post_id === postId;

export async function getTopic(v: Viewer, topicId: number, options: { page?: unknown; post?: unknown }) {
  const { topic, category, grants } = await topicWithAccess(v, topicId);
  const db = await forumDb();
  const now = nowSeconds();
  let p = page(options.page);
  const jumpTo = Number(options.post);
  if (Number.isInteger(jumpTo) && jumpTo > 0) {
    const before = await db.prepare("SELECT COUNT(*) AS n FROM forum_post WHERE topic_id = ?1 AND id < ?2").bind(topic.id, jumpTo).first<{ n: number }>();
    p = Math.floor(Number(before?.n ?? 0) / POSTS_PER_PAGE) + 1;
  }
  const [countRes, postsRes, followRes] = await db.batch([
    db.prepare("SELECT COUNT(*) AS n FROM forum_post WHERE topic_id = ?1").bind(topic.id),
    db.prepare(
      `SELECT p.*, ${AUTHOR_SQL}, rf.handle AS rt_handle FROM forum_post p
       LEFT JOIN forum_member fm ON fm.member_id = p.author_id
       LEFT JOIN forum_post rp ON rp.id = p.reply_to_id
       LEFT JOIN forum_member rf ON rf.member_id = rp.author_id
       WHERE p.topic_id = ?1 ORDER BY p.id LIMIT ?2 OFFSET ?3`,
    ).bind(topic.id, POSTS_PER_PAGE, (p - 1) * POSTS_PER_PAGE),
    db.prepare("SELECT 1 AS yes FROM forum_follow WHERE member_id = ?1 AND topic_id = ?2").bind(v.memberId ?? "", topic.id),
    db.prepare("UPDATE forum_topic SET view_count = view_count + 1 WHERE id = ?1").bind(topic.id),
  ]);
  const total = Number((countRes.results?.[0] as { n: number } | undefined)?.n ?? 0);
  const rows = postsRes.results as (PostRow & Record<string, unknown>)[];
  const ids = rows.map(r => r.id);
  const reactions = ids.length ? (await db.prepare(
    `SELECT post_id, kind, COUNT(*) AS n, MAX(member_id = ?2) AS mine FROM forum_reaction
     WHERE post_id IN (SELECT value FROM json_each(?1)) GROUP BY post_id, kind`,
  ).bind(json(ids), v.memberId ?? "").all<{ post_id: number; kind: string; n: number; mine: number }>()).results : [];

  const isTopicAuthor = !!v.memberId && topic.author_id === v.memberId;
  const canReplyHere = canPostInCategory(v, category, grants) && topic.status === "visible" && (!topic.locked || v.staff);
  const posts = rows.map((r, i) => {
    const mine = !!v.memberId && r.author_id === v.memberId;
    const showBody = r.status === "visible" || v.staff || (mine && r.status !== "deleted");
    const counts = { helpful: 0, insightful: 0 };
    const reacted = { helpful: false, insightful: false };
    for (const x of reactions.filter(x => x.post_id === r.id)) {
      if (x.kind === "helpful" || x.kind === "insightful") { counts[x.kind] = Number(x.n); reacted[x.kind] = !!x.mine; }
    }
    const visible = r.status === "visible";
    return {
      id: r.id, number: (p - 1) * POSTS_PER_PAGE + i + 1, first: isFirstPost(topic, r.id),
      author: authorFromRow(r, v.settings, now), mine,
      body: showBody ? r.body : null, status: r.status,
      hiddenReason: (r.status === "hidden" && (mine || v.staff)) ? r.hidden_reason : null,
      createdAt: r.created_at, editedAt: r.edited_at, editCount: r.edit_count,
      replyTo: r.reply_to_id ? { id: r.reply_to_id, handle: (r.rt_handle as string | null) ?? null } : null,
      reactions: counts, reacted, isAnswer: topic.answer_post_id === r.id,
      can: {
        edit: mine && visible && v.active && (!topic.locked || v.staff) && canEditOwnPost({ trust: v.trust, staff: v.staff, createdAt: r.created_at }, now),
        delete: mine && (visible || r.status === "flagged") && v.joined,
        react: v.active && !mine && visible && !!r.author_id,
        report: !!v.signedIn && v.joined && !mine && (visible || r.status === "flagged"),
        accept: visible && !isFirstPost(topic, r.id) && topic.status === "visible" && ((isTopicAuthor && v.active) || v.staff),
        moderate: v.staff,
      },
    };
  });

  let answer: { id: number; handle: string | null; excerpt: string } | null = null;
  if (topic.answer_post_id) {
    const a = await db.prepare(`SELECT p.id, p.body, fm.handle FROM forum_post p LEFT JOIN forum_member fm ON fm.member_id = p.author_id WHERE p.id = ?1 AND p.status = 'visible'`)
      .bind(topic.answer_post_id).first<{ id: number; body: string; handle: string | null }>();
    if (a) answer = { id: a.id, handle: a.handle, excerpt: plainText(a.body, 220) };
  }

  const firstPost = rows.find(r => isFirstPost(topic, r.id));
  return {
    topic: {
      id: topic.id, title: topic.title, status: topic.status, pinned: !!topic.pinned, locked: !!topic.locked,
      createdAt: topic.created_at, lastPostAt: topic.last_post_at, views: topic.view_count + 1, answerPostId: topic.answer_post_id,
    },
    category: { slug: category.slug, name: category.name, group: category.grp },
    answer,
    posts, page: p, pages: Math.max(1, Math.ceil(total / POSTS_PER_PAGE)), total,
    following: !!(followRes.results?.length),
    can: {
      reply: canReplyHere,
      replyBlocker: canReplyHere ? null : topic.locked && !v.staff ? "This topic is locked." : !v.signedIn ? "Sign in to reply." : !v.joined ? "Pick a forum name to reply." : !v.active ? "You can't post right now." : "You can't reply here.",
      follow: v.joined,
      editTitle: isTopicAuthor && v.active && topic.status === "visible" && (!topic.locked || v.staff)
        && !!firstPost && firstPost.status === "visible" && canEditOwnPost({ trust: v.trust, staff: v.staff, createdAt: topic.created_at }, now),
      moderate: v.staff,
      move: v.staff || (v.active && v.trust >= 3),
    },
  };
}

// ── Writing ──────────────────────────────────────────────────────────────────

/** Refuses blocked words, blocked sites and, for new members, more than one link. Returns a flagged word to report, if any. */
function checkText(v: Viewer, text: string): string | null {
  const blocked = findListedWord(text, v.settings.blockedWords);
  if (blocked) throw new ForumError("Your post contains a word that isn't allowed here. Please rephrase it.");
  const site = blockedDomainIn(text, v.settings.blockedDomains);
  if (site) throw new ForumError(`Links to ${site} aren't allowed here.`);
  if (!v.staff && v.trust < 1 && linkCount(text) > 1) throw new ForumError("New members can include one link per post. This opens up after a few days of taking part.");
  return v.staff ? null : findListedWord(text, v.settings.flaggedWords);
}

async function refuseDuplicate(db: D1Database, memberId: string, body: string): Promise<void> {
  const dup = await db.prepare("SELECT 1 AS yes FROM forum_post WHERE author_id = ?1 AND body = ?2 AND created_at > ?3 AND status != 'deleted' LIMIT 1")
    .bind(memberId, body, nowSeconds() - 24 * 60 * 60).first();
  if (dup) throw new ForumError("You already posted this. Edit the earlier post instead.");
}

async function limit(key: string, max: number, windowSeconds: number, message: string): Promise<void> {
  if (!await checkRateLimit(key, max, windowSeconds, { failClosed: true })) throw new ForumError(message, 429);
}

/** Notify mentioned members who can read the category. */
async function notifyMentions(v: Viewer, text: string, category: CategoryRow, topicId: number, postId: number): Promise<void> {
  const handles = mentionsIn(text).filter(h => h !== v.handle?.toLowerCase());
  if (!handles.length) return;
  const db = await forumDb();
  const { results } = await db.prepare(
    "SELECT member_id FROM forum_member WHERE lower(handle) IN (SELECT value FROM json_each(?1)) AND joined_at IS NOT NULL AND status != 'banned'",
  ).bind(json(handles)).all<{ member_id: string }>();
  const targets: string[] = [];
  for (const r of results) {
    if (r.member_id !== v.memberId && await memberCanReadCategory(r.member_id, category, v.settings)) targets.push(r.member_id);
  }
  if (targets.length) {
    await db.batch(targets.map(memberId => notificationStatement(db, { memberId, kind: "mention", actorId: v.memberId, topicId, postId, text: plainText(text, 160) })));
  }
}

async function fileAutoReport(postId: number, authorId: string, word: string): Promise<void> {
  await (await forumDb()).prepare(
    "INSERT INTO forum_report (reporter_id, target_type, target_id, target_member_id, reason, note, weight, created_at) VALUES (NULL, 'post', ?1, ?2, 'filter', ?3, 0, ?4)",
  ).bind(String(postId), authorId, `Contains the flagged word "${word}"`, nowSeconds()).run();
}

export async function createTopic(v: Viewer, input: Record<string, unknown>) {
  requireActive(v);
  const category = await categoryBySlug(String(input.category ?? ""));
  const grants = await grantedCategoryIds(v.memberId);
  if (!category || !canReadCategory(v, category, grants)) throw new ForumError("Choose a category.");
  const blocker = startTopicBlocker(v, category, grants);
  if (blocker) throw new ForumError(blocker, 403);
  const title = cleanLine(input.title);
  const body = cleanText(input.body);
  if (title.length < LIMITS.titleMin || title.length > LIMITS.titleMax) throw new ForumError(`Titles are ${LIMITS.titleMin} to ${LIMITS.titleMax} characters long.`);
  if (body.length < LIMITS.topicBodyMin) throw new ForumError(`Write at least ${LIMITS.topicBodyMin} characters.`);
  if (body.length > LIMITS.bodyMax) throw new ForumError(`Posts can be up to ${LIMITS.bodyMax.toLocaleString("en-US")} characters.`);
  const flagged = checkText(v, `${title}\n${body}`);
  const db = await forumDb();
  const memberId = v.memberId!;
  await refuseDuplicate(db, memberId, body);
  await limit(`forum-topic:${memberId}`, v.staff ? 50 : 10, 24 * 60 * 60, "You've started a lot of topics today. Please try again tomorrow.");

  const now = nowSeconds();
  const created = await db.prepare(
    "INSERT INTO forum_topic (category_id, author_id, title, last_post_at, last_author_id, created_at) VALUES (?1, ?2, ?3, ?4, ?2, ?4) RETURNING id",
  ).bind(category.id, memberId, title, now).first<{ id: number }>();
  if (!created) throw new ForumError("The topic could not be saved. Please try again.", 500);
  let postId: number;
  try {
    const [postRes] = await db.batch([
      db.prepare("INSERT INTO forum_post (topic_id, author_id, body, created_at) VALUES (?1, ?2, ?3, ?4) RETURNING id").bind(created.id, memberId, body, now),
      db.prepare("UPDATE forum_topic SET first_post_id = (SELECT MIN(id) FROM forum_post WHERE topic_id = ?1) WHERE id = ?1").bind(created.id),
      db.prepare("INSERT OR IGNORE INTO forum_follow (member_id, topic_id, created_at) VALUES (?1, ?2, ?3)").bind(memberId, created.id, now),
    ]);
    postId = Number((postRes.results?.[0] as { id: number }).id);
  } catch (error) {
    await db.prepare("DELETE FROM forum_topic WHERE id = ?1").bind(created.id).run();
    throw error;
  }
  await recount([memberId]);
  await notifyMentions(v, body, category, created.id, postId);
  if (flagged) await fileAutoReport(postId, memberId, flagged);
  return { id: created.id, postId };
}

export async function createReply(v: Viewer, topicId: number, input: Record<string, unknown>) {
  requireActive(v);
  const { topic, category, grants } = await topicWithAccess(v, topicId);
  if (topic.status !== "visible") throw new ForumError("This topic was removed.", 403);
  if (!canPostInCategory(v, category, grants)) throw new ForumError("You can't reply in this category.", 403);
  if (topic.locked && !v.staff) throw new ForumError("This topic is locked.", 403);
  const body = cleanText(input.body);
  if (body.length < LIMITS.replyBodyMin) throw new ForumError("Write a reply first.");
  if (body.length > LIMITS.bodyMax) throw new ForumError(`Posts can be up to ${LIMITS.bodyMax.toLocaleString("en-US")} characters.`);
  const flagged = checkText(v, body);
  const db = await forumDb();
  const memberId = v.memberId!;
  await refuseDuplicate(db, memberId, body);
  await limit(`forum-post:${memberId}`, v.staff ? 200 : v.trust >= 1 ? 40 : 10, 60 * 60, "You're posting very quickly. Please wait a little and try again.");

  let replyTo: { id: number; author_id: string | null } | null = null;
  const replyToId = Number(input.replyTo);
  if (Number.isInteger(replyToId) && replyToId > 0) {
    replyTo = await db.prepare("SELECT id, author_id FROM forum_post WHERE id = ?1 AND topic_id = ?2 AND status = 'visible'")
      .bind(replyToId, topic.id).first<{ id: number; author_id: string | null }>();
  }
  const now = nowSeconds();
  const [postRes] = await db.batch([
    db.prepare("INSERT INTO forum_post (topic_id, author_id, body, reply_to_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5) RETURNING id")
      .bind(topic.id, memberId, body, replyTo?.id ?? null, now),
    db.prepare("UPDATE forum_topic SET last_post_at = ?2, last_author_id = ?3 WHERE id = ?1").bind(topic.id, now, memberId),
    db.prepare("INSERT OR IGNORE INTO forum_follow (member_id, topic_id, created_at) VALUES (?1, ?2, ?3)").bind(memberId, topic.id, now),
  ]);
  const postId = Number((postRes.results?.[0] as { id: number }).id);

  // Followers get one unread "new replies" notification per topic.
  await db.prepare(
    `INSERT INTO forum_notification (member_id, kind, actor_id, topic_id, post_id, text, created_at)
     SELECT f.member_id, 'reply', ?1, ?2, ?3, ?4, ?5 FROM forum_follow f
     JOIN forum_member fm ON fm.member_id = f.member_id
     WHERE f.topic_id = ?2 AND f.member_id != ?1 AND fm.status != 'banned'
       AND NOT EXISTS (SELECT 1 FROM forum_block b WHERE b.blocker_id = f.member_id AND b.blocked_id = ?1)
     ON CONFLICT (member_id, kind, topic_id) WHERE read_at IS NULL AND kind = 'reply'
     DO UPDATE SET actor_id = excluded.actor_id, post_id = excluded.post_id, text = excluded.text, count = count + 1, created_at = excluded.created_at`,
  ).bind(memberId, topic.id, postId, plainText(body, 160), now).run();

  const ref: PostRef = { id: postId, author_id: memberId, topic_id: topic.id, category_id: category.id };
  await awardReplied(replyTo?.author_id ?? topic.author_id, memberId, ref);
  await recount([memberId, replyTo?.author_id ?? topic.author_id]);
  await notifyMentions(v, body, category, topic.id, postId);
  if (flagged) await fileAutoReport(postId, memberId, flagged);
  const total = await db.prepare("SELECT COUNT(*) AS n FROM forum_post WHERE topic_id = ?1 AND id <= ?2").bind(topic.id, postId).first<{ n: number }>();
  return { id: postId, page: Math.max(1, Math.ceil(Number(total?.n ?? 1) / POSTS_PER_PAGE)) };
}

async function postWithTopic(v: Viewer, postId: number) {
  const post = await (await forumDb()).prepare("SELECT * FROM forum_post WHERE id = ?1").bind(postId).first<PostRow>();
  if (!post) throw new ForumError("That post doesn't exist.", 404);
  const access = await topicWithAccess(v, post.topic_id);
  return { post, ...access };
}

export async function editPost(v: Viewer, postId: number, input: Record<string, unknown>) {
  requireActive(v);
  const { post, topic } = await postWithTopic(v, postId);
  if (post.author_id !== v.memberId) throw new ForumError("You can only edit your own posts.", 403);
  if (post.status !== "visible") throw new ForumError("This post can't be edited now.", 403);
  if (topic.locked && !v.staff) throw new ForumError("This topic is locked.", 403);
  const now = nowSeconds();
  if (!canEditOwnPost({ trust: v.trust, staff: v.staff, createdAt: post.created_at }, now)) {
    throw new ForumError("Posts can be edited for a day after posting. Regulars can edit any time.", 403);
  }
  const body = cleanText(input.body);
  const first = isFirstPost(topic, post.id);
  if (body.length < (first ? LIMITS.topicBodyMin : LIMITS.replyBodyMin)) throw new ForumError("The post is too short.");
  if (body.length > LIMITS.bodyMax) throw new ForumError(`Posts can be up to ${LIMITS.bodyMax.toLocaleString("en-US")} characters.`);
  let title: string | null = null;
  if (first && input.title !== undefined) {
    title = cleanLine(input.title);
    if (title.length < LIMITS.titleMin || title.length > LIMITS.titleMax) throw new ForumError(`Titles are ${LIMITS.titleMin} to ${LIMITS.titleMax} characters long.`);
  }
  const flagged = checkText(v, `${title ?? ""}\n${body}`);
  if (body === post.body && (title === null || title === topic.title)) return { ok: true, unchanged: true };
  await limit(`forum-edit:${v.memberId}`, 60, 60 * 60, "You're editing very quickly. Please wait a little.");
  const db = await forumDb();
  const statements = [];
  if (now - post.created_at > FREE_EDIT_SECONDS) {
    statements.push(db.prepare("INSERT INTO forum_post_revision (post_id, title, body, created_at) VALUES (?1, ?2, ?3, ?4)")
      .bind(post.id, first ? topic.title : null, post.body, now));
  }
  statements.push(db.prepare("UPDATE forum_post SET body = ?2, edited_at = ?3, edit_count = edit_count + 1 WHERE id = ?1").bind(post.id, body, now));
  if (title !== null && title !== topic.title) statements.push(db.prepare("UPDATE forum_topic SET title = ?2 WHERE id = ?1").bind(topic.id, title));
  await db.batch(statements);
  if (flagged) await fileAutoReport(post.id, v.memberId!, flagged);
  return { ok: true };
}

/** Authors remove their own posts. A topic's first post takes the whole topic with it only while nobody has replied. */
export async function deletePost(v: Viewer, postId: number) {
  if (!v.signedIn || !v.joined) throw new ForumError("Sign in first.", 401);
  const { post, topic } = await postWithTopic(v, postId);
  if (post.author_id !== v.memberId) throw new ForumError("You can only delete your own posts.", 403);
  if (post.status !== "visible" && post.status !== "flagged") throw new ForumError("This post can't be deleted now.", 403);
  const db = await forumDb();
  const now = nowSeconds();
  const statements = [
    db.prepare("UPDATE forum_post SET status = 'deleted', edited_at = ?2 WHERE id = ?1").bind(post.id, now),
    voidPostPoints(db, post.id, true),
  ];
  let topicDeleted = false;
  if (isFirstPost(topic, post.id)) {
    const others = await db.prepare("SELECT COUNT(*) AS n FROM forum_post WHERE topic_id = ?1 AND id != ?2 AND status = 'visible'").bind(topic.id, post.id).first<{ n: number }>();
    if (!Number(others?.n)) {
      statements.push(db.prepare("UPDATE forum_topic SET status = 'deleted' WHERE id = ?1").bind(topic.id));
      topicDeleted = true;
    }
  }
  if (topic.answer_post_id === post.id) statements.push(db.prepare("UPDATE forum_topic SET answer_post_id = NULL WHERE id = ?1").bind(topic.id));
  await db.batch(statements);
  await recount([v.memberId]);
  return { ok: true, topicDeleted };
}

export async function react(v: Viewer, postId: number, kind: unknown, on: boolean) {
  requireActive(v);
  if (kind !== "helpful" && kind !== "insightful") throw new ForumError("Unknown reaction.");
  const { post, topic, category } = await postWithTopic(v, postId);
  if (post.status !== "visible" || topic.status !== "visible") throw new ForumError("This post can't be reacted to.", 403);
  if (post.author_id === v.memberId) throw new ForumError("You can't react to your own post.", 403);
  if (!post.author_id) throw new ForumError("This member has left.", 403);
  await limit(`forum-react:${v.memberId}`, 120, 60 * 60, "You're reacting very quickly. Please wait a little.");
  const db = await forumDb();
  const ref: PostRef = { id: post.id, author_id: post.author_id, topic_id: topic.id, category_id: category.id };
  if (on) {
    const res = await db.prepare("INSERT OR IGNORE INTO forum_reaction (post_id, member_id, kind, created_at) VALUES (?1, ?2, ?3, ?4)")
      .bind(post.id, v.memberId, kind, nowSeconds()).run();
    if (res.meta.changes) await awardReaction(v, ref, kind);
  } else {
    const res = await db.prepare("DELETE FROM forum_reaction WHERE post_id = ?1 AND member_id = ?2 AND kind = ?3").bind(post.id, v.memberId, kind).run();
    if (res.meta.changes) await revokeReaction(v.memberId!, post.id, kind);
  }
  await recount([post.author_id]);
  const counts = await db.prepare("SELECT kind, COUNT(*) AS n FROM forum_reaction WHERE post_id = ?1 GROUP BY kind").bind(post.id).all<{ kind: string; n: number }>();
  const get = (k: string) => Number(counts.results.find(r => r.kind === k)?.n ?? 0);
  return { reactions: { helpful: get("helpful"), insightful: get("insightful") } };
}

export async function setAnswer(v: Viewer, topicId: number, postId: number | null) {
  const { topic, category } = await topicWithAccess(v, topicId);
  const isAuthor = !!v.memberId && topic.author_id === v.memberId;
  if (!(v.staff || (isAuthor && v.active))) throw new ForumError("Only the topic's author or a moderator can choose the answer.", 403);
  if (topic.status !== "visible") throw new ForumError("This topic was removed.", 403);
  const db = await forumDb();
  let answer: PostRef | null = null;
  if (postId !== null) {
    const post = await db.prepare("SELECT id, author_id FROM forum_post WHERE id = ?1 AND topic_id = ?2 AND status = 'visible'").bind(postId, topic.id).first<{ id: number; author_id: string | null }>();
    if (!post || isFirstPost(topic, post.id)) throw new ForumError("Choose a reply in this topic.");
    answer = { id: post.id, author_id: post.author_id, topic_id: topic.id, category_id: category.id };
  }
  const previous = topic.answer_post_id
    ? await db.prepare("SELECT author_id FROM forum_post WHERE id = ?1").bind(topic.answer_post_id).first<{ author_id: string | null }>()
    : null;
  await db.prepare("UPDATE forum_topic SET answer_post_id = ?2 WHERE id = ?1").bind(topic.id, answer?.id ?? null).run();
  await setAnswerPoints(topic, answer, v.memberId);
  if (answer?.author_id && answer.author_id !== v.memberId && answer.id !== topic.answer_post_id) {
    await notificationStatement(db, { memberId: answer.author_id, kind: "answer", actorId: v.memberId, topicId: topic.id, postId: answer.id, text: topic.title }).run();
  }
  await recount([answer?.author_id, previous?.author_id]);
  return { ok: true, answerPostId: answer?.id ?? null };
}

export async function setFollow(v: Viewer, topicId: number, on: boolean) {
  if (!v.signedIn || !v.joined) throw new ForumError("Pick a forum name to follow topics.", 401);
  const { topic } = await topicWithAccess(v, topicId);
  const db = await forumDb();
  if (on) await db.prepare("INSERT OR IGNORE INTO forum_follow (member_id, topic_id, created_at) VALUES (?1, ?2, ?3)").bind(v.memberId, topic.id, nowSeconds()).run();
  else await db.prepare("DELETE FROM forum_follow WHERE member_id = ?1 AND topic_id = ?2").bind(v.memberId, topic.id).run();
  return { following: on };
}

/** Leaders (trust level 3) and staff move topics between categories. */
export async function moveTopicByMember(v: Viewer, topicId: number, slug: unknown) {
  if (!(v.staff || (v.active && v.trust >= 3))) throw new ForumError("Only Leaders and moderators can move topics.", 403);
  const { topic } = await topicWithAccess(v, topicId);
  const target = await categoryBySlug(String(slug ?? ""));
  const grants = await grantedCategoryIds(v.memberId);
  if (!target || target.archived || !canReadCategory(v, target, grants)) throw new ForumError("Choose a category.");
  if (target.id === topic.category_id) return { ok: true };
  const db = await forumDb();
  await db.batch([
    db.prepare("UPDATE forum_topic SET category_id = ?2 WHERE id = ?1").bind(topic.id, target.id),
    db.prepare("UPDATE forum_points SET category_id = ?2 WHERE topic_id = ?1").bind(topic.id, target.id),
    db.prepare(
      "INSERT INTO forum_mod_log (actor, actor_name, action, target_type, target_id, member_id, reason, detail, created_at) VALUES (?1, ?2, 'moveTopic', 'topic', ?3, ?4, NULL, ?5, ?6)",
    ).bind(v.memberId, `@${v.handle}`, String(topic.id), topic.author_id, JSON.stringify({ to: target.slug, from: topic.category_id }), nowSeconds()),
  ]);
  return { ok: true };
}

// ── Search ───────────────────────────────────────────────────────────────────

export async function searchForum(v: Viewer, query: unknown) {
  if (!v.canRead) throw new ForumError(v.visible ? "Sign in to search the forum." : "The forum isn't open.", v.visible ? 401 : 404);
  const q = cleanLine(query).slice(0, 100);
  if (q.length < 3) return { query: q, results: [] };
  const { ids } = await readableCategories(v);
  if (!ids.length) return { query: q, results: [] };
  const like = `%${q.replace(/[\\%_]/g, m => `\\${m}`)}%`;
  const db = await forumDb();
  const { results } = await db.prepare(
    `SELECT t.id, t.title, t.last_post_at, c.slug AS c_slug, c.name AS c_name, MIN(p.id) AS post_id
     FROM forum_post p JOIN forum_topic t ON t.id = p.topic_id JOIN forum_category c ON c.id = t.category_id
     WHERE p.status = 'visible' AND t.status = 'visible' AND t.category_id IN (SELECT value FROM json_each(?2))
       AND (t.title LIKE ?1 ESCAPE '\\' OR p.body LIKE ?1 ESCAPE '\\')
     GROUP BY t.id ORDER BY t.last_post_at DESC LIMIT 30`,
  ).bind(like, json(ids)).all<{ id: number; title: string; last_post_at: number; c_slug: string; c_name: string; post_id: number }>();
  const bodies = results.length ? new Map((await db.prepare("SELECT id, body FROM forum_post WHERE id IN (SELECT value FROM json_each(?1))")
    .bind(json(results.map(r => r.post_id))).all<{ id: number; body: string }>()).results.map(r => [r.id, r.body])) : new Map<number, string>();
  const lower = q.toLowerCase();
  return {
    query: q,
    results: results.map(r => {
      const text = plainText(bodies.get(r.post_id) ?? "", 2000);
      const at = text.toLowerCase().indexOf(lower);
      const start = Math.max(0, at - 60);
      const excerpt = at < 0 ? text.slice(0, 180) : `${start > 0 ? "…" : ""}${text.slice(start, start + 180)}${start + 180 < text.length ? "…" : ""}`;
      return { topicId: r.id, title: r.title, postId: r.post_id, category: { slug: r.c_slug, name: r.c_name }, lastPostAt: r.last_post_at, excerpt };
    }),
  };
}

// ── Members ──────────────────────────────────────────────────────────────────

export async function memberProfile(v: Viewer, handle: string) {
  if (!v.canRead) throw new ForumError(v.visible ? "Sign in to see member profiles." : "The forum isn't open.", v.visible ? 401 : 404);
  const fm = await forumMemberByHandle(handle);
  if (!fm) throw new ForumError("No member has that forum name.", 404);
  const db = await forumDb();
  const now = nowSeconds();
  const { ids } = await readableCategories(v);
  const [facts, recentRes, blocksRes] = await Promise.all([
    badgeFacts(fm.member_id),
    db.prepare(
      `SELECT p.id, p.body, p.created_at, t.id AS topic_id, t.title, t.first_post_id FROM forum_post p JOIN forum_topic t ON t.id = p.topic_id
       WHERE p.author_id = ?1 AND p.status = 'visible' AND t.status = 'visible' AND t.category_id IN (SELECT value FROM json_each(?2))
       ORDER BY p.id DESC LIMIT 10`,
    ).bind(fm.member_id, json(ids)).all<{ id: number; body: string; created_at: number; topic_id: number; title: string; first_post_id: number }>(),
    v.memberId ? db.prepare("SELECT blocker_id FROM forum_block WHERE (blocker_id = ?1 AND blocked_id = ?2) OR (blocker_id = ?2 AND blocked_id = ?1)")
      .bind(v.memberId, fm.member_id).all<{ blocker_id: string }>() : Promise.resolve({ results: [] as { blocker_id: string }[] }),
  ]);
  const trust = trustOfRow(fm, v.settings, now);
  const role = roleOf(fm.role);
  const self = fm.member_id === v.memberId;
  const iBlocked = blocksRes.results.some(b => b.blocker_id === v.memberId);
  const blockedMe = blocksRes.results.some(b => b.blocker_id === fm.member_id);
  const messageBlocker = self ? "This is you."
    : !v.settings.messages ? "Private messages are switched off."
    : !v.active ? "You can't send messages right now."
    : fm.status === "banned" ? "This member can't receive messages."
    : (iBlocked || blockedMe) && !v.staff ? "You can't message this member."
    : fm.dm_policy === "none" && !v.staff ? "This member doesn't accept new private messages."
    : null;
  return {
    member: {
      handle: fm.handle, bio: fm.bio, role, trust, rank: TRUST_NAMES[trust], points: fm.points, posts: fm.post_count,
      topics: facts.topics, answers: facts.answers, reactionsReceived: facts.reactionsReceived,
      joinedAt: fm.joined_at, verified: fm.verified_title, founding: !!fm.founding, banned: fm.status === "banned",
      badges: badgesFor({
        postCount: fm.post_count, answers: facts.answers, reactionsReceived: facts.reactionsReceived, founding: !!fm.founding,
        verifiedTitle: fm.verified_title, role, trust, specialistIn: facts.specialistIn,
      }),
      unlocks: TRUST_UNLOCKS[trust],
    },
    recent: recentRes.results.map(r => ({ postId: r.id, topicId: r.topic_id, title: r.title, started: r.first_post_id === r.id, createdAt: r.created_at, excerpt: plainText(r.body, 160) })),
    self,
    blocked: iBlocked,
    can: { message: !messageBlocker, messageBlocker, block: v.joined && !self, report: v.joined && !self },
    staffView: v.staff ? {
      memberId: fm.member_id, status: fm.status, mutedUntil: fm.muted_until, suspendedUntil: fm.suspended_until,
      trustOverride: fm.trust_override, leaderConfirmed: !!fm.leader_confirmed, lastWarningAt: fm.last_warning_at,
    } : null,
  };
}

// ── Joining and the member's own forum settings ─────────────────────────────

export async function joinForum(v: Viewer, input: Record<string, unknown>) {
  if (!v.signedIn || !v.memberId) throw new ForumError("Sign in first.", 401);
  if (v.joined) throw new ForumError("You've already joined the forum.");
  if (v.fm?.status === "banned") throw new ForumError("Your forum access has been removed.", 403);
  if (input.accept !== true) throw new ForumError("Please accept the community guidelines to join.");
  const checked = validateHandle(input.handle);
  if (!checked.ok) throw new ForumError(checked.error);
  await limit(`forum-join:${v.memberId}`, 10, 60 * 60, "Too many tries. Please wait a little.");
  const db = await forumDb();
  const now = nowSeconds();
  const taken = await db.prepare("SELECT member_id FROM forum_member WHERE handle = ?1").bind(checked.handle).first<{ member_id: string }>();
  if (taken && taken.member_id !== v.memberId) throw new ForumError("That forum name is taken. Please pick another.");
  // A row an admin created ahead (a role or approval) keeps its status; everyone else follows the join policy.
  const status = v.settings.joinPolicy === "approval" ? "pending" : "active";
  try {
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO forum_member (member_id, status, created_at) VALUES (?1, ?2, ?3)").bind(v.memberId, status, now),
      db.prepare(
        "UPDATE forum_member SET handle = ?2, joined_at = COALESCE(joined_at, ?3), last_seen_at = ?3, founding = CASE WHEN ?4 = 1 THEN 1 ELSE founding END WHERE member_id = ?1",
      ).bind(v.memberId, checked.handle, now, v.settings.foundingMembers ? 1 : 0),
    ]);
  } catch (error) {
    if (/UNIQUE/i.test(String(error))) throw new ForumError("That forum name is taken. Please pick another.");
    throw error;
  }
  const row = await db.prepare("SELECT status FROM forum_member WHERE member_id = ?1").bind(v.memberId).first<{ status: string }>();
  return { ok: true, handle: checked.handle, pending: row?.status === "pending" };
}

const HANDLE_CHANGE_DAYS = 30;

export async function updateForumProfile(v: Viewer, input: Record<string, unknown>) {
  if (!v.signedIn || !v.joined || !v.fm) throw new ForumError("Join the forum first.", 401);
  const db = await forumDb();
  const now = nowSeconds();
  const sets: string[] = [];
  const values: unknown[] = [];
  const set = (column: string, value: unknown) => { values.push(value); sets.push(`${column} = ?${values.length + 1}`); };
  if (input.handle !== undefined && String(input.handle).replace(/^@/, "") !== v.fm.handle) {
    if (v.standing !== "active" && v.standing !== "pending") throw new ForumError("You can't change your forum name right now.", 403);
    const checked = validateHandle(input.handle);
    if (!checked.ok) throw new ForumError(checked.error);
    if (v.fm.handle_changed_at && now - v.fm.handle_changed_at < HANDLE_CHANGE_DAYS * 24 * 60 * 60) {
      throw new ForumError(`You can change your forum name once every ${HANDLE_CHANGE_DAYS} days.`);
    }
    const taken = await db.prepare("SELECT member_id FROM forum_member WHERE handle = ?1").bind(checked.handle).first<{ member_id: string }>();
    if (taken && taken.member_id !== v.memberId) throw new ForumError("That forum name is taken. Please pick another.");
    set("handle", checked.handle);
    set("handle_changed_at", now);
  }
  if (input.bio !== undefined) {
    const bio = cleanText(input.bio);
    if (bio.length > LIMITS.bioMax) throw new ForumError(`Keep your bio under ${LIMITS.bioMax} characters.`);
    if (findListedWord(bio, v.settings.blockedWords) || blockedDomainIn(bio, v.settings.blockedDomains)) throw new ForumError("Your bio contains something that isn't allowed here.");
    set("bio", bio || null);
  }
  if (input.dmPolicy !== undefined) {
    if (input.dmPolicy !== "anyone" && input.dmPolicy !== "none") throw new ForumError("Choose who can message you.");
    set("dm_policy", input.dmPolicy);
  }
  if (input.hideFromBoard !== undefined) set("hide_from_board", input.hideFromBoard === true ? 1 : 0);
  if (!sets.length) return { ok: true };
  try {
    await db.prepare(`UPDATE forum_member SET ${sets.join(", ")} WHERE member_id = ?1`).bind(v.memberId, ...values).run();
  } catch (error) {
    if (/UNIQUE/i.test(String(error))) throw new ForumError("That forum name is taken. Please pick another.");
    throw error;
  }
  return { ok: true };
}

// ── Notifications ────────────────────────────────────────────────────────────

export async function listNotifications(v: Viewer) {
  if (!v.signedIn || !v.joined) throw new ForumError("Join the forum to get notifications.", 401);
  const db = await forumDb();
  const { results } = await db.prepare(
    `SELECT n.*, fm.handle AS actor_handle, t.title AS topic_title, a.id AS appeal_id, a.status AS appeal_status, l.created_at AS action_at
     FROM forum_notification n
     LEFT JOIN forum_member fm ON fm.member_id = n.actor_id
     LEFT JOIN forum_topic t ON t.id = n.topic_id
     LEFT JOIN forum_mod_log l ON l.id = n.action_id
     LEFT JOIN forum_appeal a ON a.action_id = n.action_id
     WHERE n.member_id = ?1 ORDER BY n.id DESC LIMIT 60`,
  ).bind(v.memberId).all<Record<string, unknown>>();
  const now = nowSeconds();
  return {
    notifications: results.map(r => ({
      id: Number(r.id), kind: String(r.kind), actor: (r.actor_handle as string | null) ?? null,
      topicId: (r.topic_id as number | null) ?? null, topicTitle: (r.topic_title as string | null) ?? null, postId: (r.post_id as number | null) ?? null,
      text: (r.text as string | null) ?? null, count: Number(r.count ?? 1), createdAt: Number(r.created_at), read: r.read_at !== null,
      actionId: (r.action_id as number | null) ?? null,
      appeal: r.action_id ? (r.appeal_id ? String(r.appeal_status) : (r.action_at && now - Number(r.action_at) < 30 * 24 * 60 * 60 ? "available" : "closed")) : null,
    })),
  };
}

export async function markNotificationsRead(v: Viewer, ids: unknown) {
  if (!v.signedIn || !v.joined) throw new ForumError("Join the forum first.", 401);
  const db = await forumDb();
  const now = nowSeconds();
  if (Array.isArray(ids) && ids.length) {
    const clean = ids.map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 200);
    await db.prepare("UPDATE forum_notification SET read_at = ?2 WHERE member_id = ?1 AND read_at IS NULL AND id IN (SELECT value FROM json_each(?3))")
      .bind(v.memberId, now, json(clean)).run();
  } else {
    await db.prepare("UPDATE forum_notification SET read_at = ?2 WHERE member_id = ?1 AND read_at IS NULL").bind(v.memberId, now).run();
  }
  return { ok: true };
}

export async function unreadNotificationCount(memberId: string): Promise<number> {
  const row = await (await forumDb()).prepare("SELECT COUNT(*) AS n FROM forum_notification WHERE member_id = ?1 AND read_at IS NULL").bind(memberId).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

export type { ForumMemberRow };
