/**
 * /api/forum/leaderboard?period=week|month|all&category=slug
 * Points by period, overall or within one category. Staff and members who
 * chose to hide are left out.
 */
import { NextRequest } from "next/server";
import { handle } from "@/src/lib/forum-http";
import { leaderboard, type Period } from "@/src/lib/forum-points";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const period = (["week", "month", "all"].includes(q.get("period") ?? "") ? q.get("period") : "month") as Period;
  return handle(request, v => leaderboard(v, period, q.get("category") || null));
}
