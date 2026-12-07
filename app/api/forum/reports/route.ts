/**
 * /api/forum/reports
 *   POST { type: "post" | "message" | "member", id, reason, note? }   report to the moderators
 *   POST { type: "appeal", actionId, note }                           appeal a staff decision
 */
import { NextRequest } from "next/server";
import { handle, readJson } from "@/src/lib/forum-http";
import { createAppeal, createReport } from "@/src/lib/forum-moderation";

export const dynamic = "force-dynamic";

export function POST(request: NextRequest) {
  return handle(request, async v => {
    const body = await readJson(request);
    return body.type === "appeal" ? createAppeal(v, body) : createReport(v, body);
  }, { write: true, allowClosed: true });
}
