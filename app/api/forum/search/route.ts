/**
 * /api/forum/search?q=words — topics whose title or posts contain the words,
 * in categories the visitor can read. Limited per network address.
 */
import { NextRequest } from "next/server";
import { handle } from "@/src/lib/forum-http";
import { searchForum } from "@/src/lib/forum-content";
import { ForumError } from "@/src/lib/forum-store";
import { checkRateLimit, getClientIp } from "@/src/lib/rate-limit";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return handle(request, async v => {
    if (!await checkRateLimit(`forum-search:${getClientIp(request)}`, 30, 60)) throw new ForumError("Too many searches. Please wait a minute.", 429);
    return searchForum(v, request.nextUrl.searchParams.get("q"));
  });
}
