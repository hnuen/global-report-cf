/**
 * /api/forum/notifications
 *   GET   the latest notifications (replies, mentions, answers, staff decisions)
 *   POST  { ids? }   mark read (all when ids is missing)
 * Members who are suspended can still read these, to see the reason and appeal.
 */
import { NextRequest } from "next/server";
import { handle, readJson } from "@/src/lib/forum-http";
import { listNotifications, markNotificationsRead } from "@/src/lib/forum-content";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return handle(request, v => listNotifications(v), { allowClosed: true });
}

export function POST(request: NextRequest) {
  return handle(request, async v => markNotificationsRead(v, (await readJson(request)).ids), { write: true, allowClosed: true });
}
