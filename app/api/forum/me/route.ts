/**
 * /api/forum/me — the forum as this visitor sees it.
 *   GET    whether the forum is open to them, their forum profile and unread counts
 *   POST   join: { handle, accept: true }
 *   PATCH  { handle?, bio?, dmPolicy?: "anyone" | "none", hideFromBoard? }
 */
import { NextRequest } from "next/server";
import { handle, readJson } from "@/src/lib/forum-http";
import { joinForum, unreadNotificationCount, updateForumProfile } from "@/src/lib/forum-content";
import { messageCounts } from "@/src/lib/forum-messages";
import { staffCounts } from "@/src/lib/forum-moderation";
import { TRUST_NAMES, TRUST_UNLOCKS } from "@/src/lib/forum-rules";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return handle(request, async v => {
    const fm = v.fm;
    const counts = v.joined && v.memberId && v.visible ? {
      notifications: await unreadNotificationCount(v.memberId),
      ...(await messageCounts(v.memberId)),
      staff: v.staff ? await staffCounts() : 0,
    } : null;
    return {
      visible: v.visible,
      mode: v.visible ? v.settings.mode : "off",
      canRead: v.canRead,
      readAccess: v.settings.readAccess,
      joinPolicy: v.settings.joinPolicy,
      messages: v.settings.messages,
      topicTrust: v.settings.topicTrust,
      signedIn: !!v.signedIn,
      needsHandle: !!v.signedIn && !v.joined && fm?.status !== "banned",
      member: v.joined && fm ? {
        handle: fm.handle, role: v.role, staff: v.staff, trust: v.trust, rank: TRUST_NAMES[v.trust], unlocks: TRUST_UNLOCKS[v.trust],
        standing: v.standing, points: fm.points, posts: fm.post_count, bio: fm.bio, dmPolicy: fm.dm_policy,
        hideFromBoard: !!fm.hide_from_board, mutedUntil: fm.muted_until, suspendedUntil: fm.suspended_until,
        handleChangedAt: fm.handle_changed_at, joinedAt: fm.joined_at,
      } : null,
      counts,
    };
  }, { allowClosed: true });
}

export function POST(request: NextRequest) {
  return handle(request, async v => joinForum(v, await readJson(request)), { write: true });
}

export function PATCH(request: NextRequest) {
  return handle(request, async v => updateForumProfile(v, await readJson(request)), { write: true });
}
