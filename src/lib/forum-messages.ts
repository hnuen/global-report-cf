/**
 * Private one-to-one messages. A first message from a member waits in the
 * other member's Requests until they accept or reply; declining or blocking
 * stops further messages. Staff messages arrive directly. Moderators never
 * read conversations, only a message a participant reports (with the five
 * before it). Server-only.
 */
import { plainText } from "./forum-markup.ts";
import { blockedDomainIn, cleanText, findListedWord, linkCount, LIMITS, newConversationLimit, TRUST_NAMES } from "./forum-rules.ts";
import {
  AUTHOR_SQL, authorFromRow, ForumError, forumDb, forumMemberByHandle, nowSeconds, requireActive, type Viewer,
} from "./forum-store.ts";
import { checkRateLimit } from "./rate-limit.ts";

interface ConversationRow {
  id: number; a_id: string; b_id: string; started_by: string; status: "request" | "active" | "declined";
  created_at: number; last_message_at: number; last_sender_id: string | null;
  a_read_at: number; b_read_at: number; a_archived: number; b_archived: number;
}

const side = (c: ConversationRow, memberId: string) => c.a_id === memberId ? "a" : "b";
const otherOf = (c: ConversationRow, memberId: string) => c.a_id === memberId ? c.b_id : c.a_id;

function requireJoined(v: Viewer): string {
  if (!v.signedIn || !v.memberId) throw new ForumError("Sign in to see your messages.", 401);
  if (!v.joined) throw new ForumError("Pick a forum name first.", 403);
  if (!v.visible) throw new ForumError("The forum isn't open.", 404);
  return v.memberId;
}

function requireMessages(v: Viewer) {
  if (!v.settings.messages) throw new ForumError("Private messages are switched off.", 403);
}

function checkMessageText(v: Viewer, raw: unknown): string {
  const body = cleanText(raw);
  if (!body) throw new ForumError("Write a message first.");
  if (body.length > LIMITS.messageMax) throw new ForumError(`Messages can be up to ${LIMITS.messageMax.toLocaleString("en-US")} characters.`);
  if (findListedWord(body, v.settings.blockedWords)) throw new ForumError("Your message contains a word that isn't allowed here.");
  const site = blockedDomainIn(body, v.settings.blockedDomains);
  if (site) throw new ForumError(`Links to ${site} aren't allowed here.`);
  if (!v.staff && v.trust < 1 && linkCount(body) > 1) throw new ForumError("New members can include one link per message.");
  return body;
}

async function blockedBetween(a: string, b: string): Promise<boolean> {
  const row = await (await forumDb()).prepare(
    "SELECT 1 AS yes FROM forum_block WHERE (blocker_id = ?1 AND blocked_id = ?2) OR (blocker_id = ?2 AND blocked_id = ?1) LIMIT 1",
  ).bind(a, b).first();
  return !!row;
}

async function conversationFor(memberId: string, id: number): Promise<ConversationRow> {
  const c = await (await forumDb()).prepare("SELECT * FROM forum_conversation WHERE id = ?1 AND (a_id = ?2 OR b_id = ?2)").bind(id, memberId).first<ConversationRow>();
  if (!c) throw new ForumError("That conversation doesn't exist.", 404);
  return c;
}

export type Box = "inbox" | "requests" | "archived";

export async function listConversations(v: Viewer, box: Box) {
  const me = requireJoined(v);
  const db = await forumDb();
  const now = nowSeconds();
  const filter = box === "requests"
    ? "c.status = 'request' AND c.started_by != ?1 AND (CASE WHEN c.a_id = ?1 THEN c.a_archived ELSE c.b_archived END) = 0"
    : box === "archived"
      ? "((CASE WHEN c.a_id = ?1 THEN c.a_archived ELSE c.b_archived END) = 1 OR (c.status = 'declined' AND c.started_by != ?1))"
      : "(c.status = 'active' OR c.started_by = ?1) AND (CASE WHEN c.a_id = ?1 THEN c.a_archived ELSE c.b_archived END) = 0";
  const { results } = await db.prepare(
    `SELECT c.*, ${AUTHOR_SQL},
       (SELECT m.body FROM forum_message m WHERE m.conversation_id = c.id AND m.status = 'visible' ORDER BY m.id DESC LIMIT 1) AS last_body
     FROM forum_conversation c
     LEFT JOIN forum_member fm ON fm.member_id = CASE WHEN c.a_id = ?1 THEN c.b_id ELSE c.a_id END
     WHERE (c.a_id = ?1 OR c.b_id = ?1) AND ${filter}
     ORDER BY c.last_message_at DESC LIMIT 100`,
  ).bind(me).all<ConversationRow & Record<string, unknown>>();
  return {
    box,
    conversations: results.map(c => {
      const mine = side(c, me);
      const readAt = mine === "a" ? c.a_read_at : c.b_read_at;
      return {
        id: c.id, other: authorFromRow(c, v.settings, now), status: c.status, startedByMe: c.started_by === me,
        lastMessageAt: c.last_message_at, lastFromMe: c.last_sender_id === me,
        preview: plainText(String(c.last_body ?? ""), 120),
        unread: c.last_sender_id !== me && readAt < c.last_message_at,
      };
    }),
    counts: await messageCounts(me),
  };
}

export async function messageCounts(memberId: string): Promise<{ unread: number; requests: number }> {
  const row = await (await forumDb()).prepare(
    `SELECT
       SUM(CASE WHEN c.status != 'declined' AND (c.status = 'active' OR c.started_by = ?1) AND c.last_sender_id != ?1
                 AND (CASE WHEN c.a_id = ?1 THEN c.a_read_at ELSE c.b_read_at END) < c.last_message_at
                 AND (CASE WHEN c.a_id = ?1 THEN c.a_archived ELSE c.b_archived END) = 0 THEN 1 ELSE 0 END) AS unread,
       SUM(CASE WHEN c.status = 'request' AND c.started_by != ?1
                 AND (CASE WHEN c.a_id = ?1 THEN c.a_archived ELSE c.b_archived END) = 0 THEN 1 ELSE 0 END) AS requests
     FROM forum_conversation c WHERE c.a_id = ?1 OR c.b_id = ?1`,
  ).bind(memberId).first<{ unread: number | null; requests: number | null }>();
  return { unread: Number(row?.unread ?? 0), requests: Number(row?.requests ?? 0) };
}

/** Sends to a member by forum name, starting a conversation (as a request) if there isn't one. */
export async function startConversation(v: Viewer, input: Record<string, unknown>) {
  requireActive(v);
  requireMessages(v);
  const me = v.memberId!;
  const target = await forumMemberByHandle(String(input.to ?? ""));
  if (!target) throw new ForumError("No member has that forum name.", 404);
  if (target.member_id === me) throw new ForumError("You can't message yourself.");
  if (target.status === "banned") throw new ForumError("This member can't receive messages.", 403);
  const [a, b] = me < target.member_id ? [me, target.member_id] : [target.member_id, me];
  const db = await forumDb();
  const existing = await db.prepare("SELECT id FROM forum_conversation WHERE a_id = ?1 AND b_id = ?2").bind(a, b).first<{ id: number }>();
  if (existing) return sendMessage(v, existing.id, input);
  if (!v.staff && await blockedBetween(me, target.member_id)) throw new ForumError("You can't message this member.", 403);
  if (!v.staff && target.dm_policy === "none") throw new ForumError("This member doesn't accept new private messages.", 403);
  const body = checkMessageText(v, input.body);
  const max = newConversationLimit(v.trust, v.staff);
  if (!await checkRateLimit(`forum-dm-new:${me}`, max, 24 * 60 * 60, { failClosed: true })) {
    throw new ForumError(v.trust < 1 && !v.staff
      ? `New members can start ${max} conversations a day. This opens up at the ${TRUST_NAMES[1]} trust level.`
      : "You've started a lot of conversations today. Please try again tomorrow.", 429);
  }
  const now = nowSeconds();
  const status = v.staff ? "active" : "request";
  const created = await db.prepare(
    `INSERT INTO forum_conversation (a_id, b_id, started_by, status, created_at, last_message_at, last_sender_id, a_read_at, b_read_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?3, CASE WHEN ?1 = ?3 THEN ?5 ELSE 0 END, CASE WHEN ?2 = ?3 THEN ?5 ELSE 0 END) RETURNING id`,
  ).bind(a, b, me, status, now).first<{ id: number }>();
  if (!created) throw new ForumError("The message could not be sent. Please try again.", 500);
  await db.prepare("INSERT INTO forum_message (conversation_id, sender_id, body, created_at) VALUES (?1, ?2, ?3, ?4)").bind(created.id, me, body, now).run();
  return { id: created.id, status };
}

export async function sendMessage(v: Viewer, id: number, input: Record<string, unknown>) {
  requireActive(v);
  requireMessages(v);
  const me = v.memberId!;
  const c = await conversationFor(me, id);
  const otherId = otherOf(c, me);
  const db = await forumDb();
  const other = await db.prepare("SELECT status FROM forum_member WHERE member_id = ?1").bind(otherId).first<{ status: string }>();
  if (!other || other.status === "banned") throw new ForumError("This member can't receive messages.", 403);
  if (!v.staff && await blockedBetween(me, otherId)) throw new ForumError("You can't message this member.", 403);
  if (c.status === "declined" && !v.staff) {
    throw new ForumError(c.started_by === me ? "This member isn't accepting your messages." : "You declined this conversation. Unblock or start again from their profile.", 403);
  }
  if (c.status === "request" && c.started_by === me && !v.staff) throw new ForumError("Your first message is waiting for them to accept. You can send more once they do.", 403);
  const body = checkMessageText(v, input.body);
  if (!await checkRateLimit(`forum-dm:${me}`, v.staff ? 300 : 60, 60 * 60, { failClosed: true })) {
    throw new ForumError("You're sending messages very quickly. Please wait a little.", 429);
  }
  const now = nowSeconds();
  const mine = side(c, me);
  // Replying to a request accepts it; a new message brings the conversation back out of the archive.
  await db.batch([
    db.prepare("INSERT INTO forum_message (conversation_id, sender_id, body, created_at) VALUES (?1, ?2, ?3, ?4)").bind(c.id, me, body, now),
    db.prepare(
      `UPDATE forum_conversation SET last_message_at = ?2, last_sender_id = ?3, a_archived = 0, b_archived = 0,
         status = CASE WHEN status != 'active' THEN 'active' ELSE status END,
         ${mine}_read_at = ?2 WHERE id = ?1`,
    ).bind(c.id, now, me),
  ]);
  return { id: c.id, status: "active" };
}

export async function getConversation(v: Viewer, id: number, afterId: unknown) {
  const me = requireJoined(v);
  const c = await conversationFor(me, id);
  const db = await forumDb();
  const now = nowSeconds();
  const after = Math.max(0, Math.floor(Number(afterId) || 0));
  const otherId = otherOf(c, me);
  const mine = side(c, me);
  const [messagesRes, otherRes, blockRes] = await db.batch([
    db.prepare(
      `SELECT id, sender_id, body, status, created_at FROM (
         SELECT id, sender_id, body, status, created_at FROM forum_message WHERE conversation_id = ?1 AND id > ?2 ORDER BY id DESC LIMIT 200
       ) ORDER BY id`,
    ).bind(c.id, after),
    db.prepare(`SELECT ${AUTHOR_SQL}, fm.dm_policy AS dm_policy FROM forum_member fm WHERE fm.member_id = ?1`).bind(otherId),
    db.prepare("SELECT blocker_id FROM forum_block WHERE (blocker_id = ?1 AND blocked_id = ?2) OR (blocker_id = ?2 AND blocked_id = ?1)").bind(me, otherId),
    // Only write when something new arrived since the last look (the page checks every 20 seconds).
    db.prepare(`UPDATE forum_conversation SET ${mine}_read_at = ?2 WHERE id = ?1 AND ${mine}_read_at < last_message_at`).bind(c.id, now),
  ]);
  const otherRow = (otherRes.results?.[0] ?? {}) as Record<string, unknown>;
  const blocks = blockRes.results as { blocker_id: string }[];
  const iBlocked = blocks.some(b => b.blocker_id === me);
  const blockedMe = blocks.some(b => b.blocker_id === otherId);
  const waiting = c.status === "request" && c.started_by === me;
  const incomingRequest = c.status === "request" && c.started_by !== me;
  const sendBlocker = !v.settings.messages ? "Private messages are switched off."
    : !v.active ? "You can't send messages right now."
    : (iBlocked || blockedMe) && !v.staff ? (iBlocked ? "You blocked this member." : "You can't message this member.")
    : c.status === "declined" && !v.staff ? (c.started_by === me ? "This member isn't accepting your messages." : "You declined this conversation.")
    : waiting && !v.staff ? "Waiting for them to accept your first message."
    : null;
  return {
    conversation: { id: c.id, status: c.status, startedByMe: c.started_by === me, createdAt: c.created_at, archived: !!(mine === "a" ? c.a_archived : c.b_archived) },
    other: authorFromRow(otherRow, v.settings, now),
    messages: (messagesRes.results as { id: number; sender_id: string; body: string; status: string; created_at: number }[]).map(m => ({
      id: m.id, mine: m.sender_id === me, body: m.status === "visible" ? m.body : null, hidden: m.status !== "visible", createdAt: m.created_at,
    })),
    blocked: iBlocked,
    can: { send: !sendBlocker, sendBlocker, accept: incomingRequest, decline: incomingRequest, report: true },
  };
}

export async function updateConversation(v: Viewer, id: number, action: unknown) {
  const me = requireJoined(v);
  const c = await conversationFor(me, id);
  const db = await forumDb();
  const mine = side(c, me);
  switch (action) {
    case "accept":
    case "decline":
      if (c.status !== "request" || c.started_by === me) throw new ForumError("There is no request to answer here.");
      await db.prepare("UPDATE forum_conversation SET status = ?2 WHERE id = ?1").bind(c.id, action === "accept" ? "active" : "declined").run();
      return { ok: true, status: action === "accept" ? "active" : "declined" };
    case "archive":
    case "unarchive":
      await db.prepare(`UPDATE forum_conversation SET ${mine}_archived = ?2 WHERE id = ?1`).bind(c.id, action === "archive" ? 1 : 0).run();
      return { ok: true };
    default:
      throw new ForumError("Unknown action.");
  }
}

// ── Blocking ─────────────────────────────────────────────────────────────────

export async function setBlock(v: Viewer, handle: string, on: boolean) {
  const me = requireJoined(v);
  const target = await forumMemberByHandle(handle);
  if (!target) throw new ForumError("No member has that forum name.", 404);
  if (target.member_id === me) throw new ForumError("You can't block yourself.");
  const db = await forumDb();
  if (on) {
    const [a, b] = me < target.member_id ? [me, target.member_id] : [target.member_id, me];
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO forum_block (blocker_id, blocked_id, created_at) VALUES (?1, ?2, ?3)").bind(me, target.member_id, nowSeconds()),
      // A request waiting from the blocked member is declined.
      db.prepare("UPDATE forum_conversation SET status = 'declined' WHERE a_id = ?1 AND b_id = ?2 AND status = 'request' AND started_by = ?3").bind(a, b, target.member_id),
    ]);
  } else {
    await db.prepare("DELETE FROM forum_block WHERE blocker_id = ?1 AND blocked_id = ?2").bind(me, target.member_id).run();
  }
  return { blocked: on };
}

export async function listBlocks(v: Viewer) {
  const me = requireJoined(v);
  const { results } = await (await forumDb()).prepare(
    "SELECT fm.handle, b.created_at FROM forum_block b JOIN forum_member fm ON fm.member_id = b.blocked_id WHERE b.blocker_id = ?1 ORDER BY b.created_at DESC",
  ).bind(me).all<{ handle: string | null; created_at: number }>();
  return { blocked: results.filter(r => r.handle).map(r => ({ handle: r.handle!, since: r.created_at })) };
}
