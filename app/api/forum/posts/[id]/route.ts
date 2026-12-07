/**
 * /api/forum/posts/:id
 *   PATCH   { body, title? }                        edit your own post (title: first post only)
 *   DELETE                                          delete your own post
 *   POST    { action: "react" | "unreact", kind: "helpful" | "insightful" }
 */
import { NextRequest } from "next/server";
import { handle, numberParam, readJson } from "@/src/lib/forum-http";
import { deletePost, editPost, react } from "@/src/lib/forum-content";
import { ForumError } from "@/src/lib/forum-store";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Context) {
  const id = numberParam((await params).id);
  return handle(request, async v => editPost(v, id, await readJson(request)), { write: true });
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const id = numberParam((await params).id);
  return handle(request, v => deletePost(v, id), { write: true });
}

export async function POST(request: NextRequest, { params }: Context) {
  const id = numberParam((await params).id);
  return handle(request, async v => {
    const body = await readJson(request);
    if (body.action !== "react" && body.action !== "unreact") throw new ForumError("Unknown action.");
    return react(v, id, body.kind, body.action === "react");
  }, { write: true });
}
