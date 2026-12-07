/**
 * /api/forum/mod — staff work: the report queue, appeals, approvals and the log.
 *   GET   the queue (reports grouped by what was reported, appeals, members waiting for approval, recent log)
 *   GET   ?log=1&member=ID   the staff log, optionally for one member
 *   POST  { action, ... }    see moderate() in src/lib/forum-moderation.ts
 *
 * Open to forum moderators and admins signed in as members, and to the admin
 * console, which sends ADMIN_SECRET in the x-admin-secret header.
 */
import { NextRequest } from "next/server";
import { handleStaff, readJson } from "@/src/lib/forum-http";
import { moderate, moderationLog, moderationQueue } from "@/src/lib/forum-moderation";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  return handleStaff(request, process.env.ADMIN_SECRET, async (actor, settings) => q.get("log")
    ? { log: await moderationLog(actor, { limit: 300, memberId: q.get("member") }) }
    : moderationQueue(actor, settings));
}

export function POST(request: NextRequest) {
  return handleStaff(request, process.env.ADMIN_SECRET, async (actor, settings) => moderate(actor, settings, await readJson(request)), { write: true });
}
