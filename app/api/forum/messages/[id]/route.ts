/**
 * /api/forum/messages/:id
 *   GET    ?after=ID   messages (the page asks again every 20 seconds for new ones)
 *   POST   { body }    send
 *   PATCH  { action: "accept" | "decline" | "archive" | "unarchive" }
 */
import { NextRequest } from "next/server";
import { handle, numberParam, readJson } from "@/src/lib/forum-http";
import { getConversation, sendMessage, updateConversation } from "@/src/lib/forum-messages";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Context) {
  const id = numberParam((await params).id);
  return handle(request, v => getConversation(v, id, request.nextUrl.searchParams.get("after")));
}

export async function POST(request: NextRequest, { params }: Context) {
  const id = numberParam((await params).id);
  return handle(request, async v => sendMessage(v, id, await readJson(request)), { write: true });
}

export async function PATCH(request: NextRequest, { params }: Context) {
  const id = numberParam((await params).id);
  return handle(request, async v => updateConversation(v, id, (await readJson(request)).action), { write: true });
}
