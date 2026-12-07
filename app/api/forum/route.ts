/**
 * /api/forum — the forum's front page: categories by group with their
 * activity, and the latest topics the visitor can read.
 */
import { NextRequest } from "next/server";
import { handle } from "@/src/lib/forum-http";
import { forumHome } from "@/src/lib/forum-content";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return handle(request, v => forumHome(v));
}
