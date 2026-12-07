/**
 * /api/forum/topics
 *   GET   ?category=slug&page=N   topics in a category
 *   GET   ?postable=1             categories this member may start a topic in
 *   POST  { category, title, body }   start a topic
 */
import { NextRequest } from "next/server";
import { handle, readJson } from "@/src/lib/forum-http";
import { createTopic, listTopics, postableCategories } from "@/src/lib/forum-content";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  return handle(request, async v => params.get("postable")
    ? { categories: await postableCategories(v) }
    : listTopics(v, params.get("category") ?? "", params.get("page")));
}

export function POST(request: NextRequest) {
  return handle(request, async v => createTopic(v, await readJson(request)), { write: true });
}
