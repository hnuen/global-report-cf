/**
 * /api/forum/topics/:id
 *   GET    ?page=N or ?post=ID     the topic and a page of posts
 *   POST   { body, replyTo? }      reply
 *   PATCH  { action: "follow" | "unfollow" }
 *          { action: "answer", postId | null }   the topic's author or staff choose the answer
 *          { action: "move", category }          Leaders and staff
 */
import { NextRequest } from "next/server";
import { handle, numberParam, readJson } from "@/src/lib/forum-http";
import { createReply, getTopic, moveTopicByMember, setAnswer, setFollow } from "@/src/lib/forum-content";
import { ForumError } from "@/src/lib/forum-store";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Context) {
  const id = numberParam((await params).id);
  const q = request.nextUrl.searchParams;
  return handle(request, v => getTopic(v, id, { page: q.get("page"), post: q.get("post") }));
}

export async function POST(request: NextRequest, { params }: Context) {
  const id = numberParam((await params).id);
  return handle(request, async v => createReply(v, id, await readJson(request)), { write: true });
}

export async function PATCH(request: NextRequest, { params }: Context) {
  const id = numberParam((await params).id);
  return handle(request, async v => {
    const body = await readJson(request);
    switch (body.action) {
      case "follow": return setFollow(v, id, true);
      case "unfollow": return setFollow(v, id, false);
      case "answer": return setAnswer(v, id, body.postId === null ? null : numberParam(String(body.postId)) || null);
      case "move": return moveTopicByMember(v, id, body.category);
      default: throw new ForumError("Unknown action.");
    }
  }, { write: true });
}
