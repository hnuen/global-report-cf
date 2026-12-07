/**
 * /api/forum/messages
 *   GET   ?box=inbox|requests|archived   your conversations
 *   POST  { to: handle, body }           send a private message (a first message waits as a request)
 */
import { NextRequest } from "next/server";
import { handle, readJson } from "@/src/lib/forum-http";
import { listConversations, startConversation, type Box } from "@/src/lib/forum-messages";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  const box = request.nextUrl.searchParams.get("box");
  return handle(request, v => listConversations(v, (box === "requests" || box === "archived" ? box : "inbox") as Box));
}

export function POST(request: NextRequest) {
  return handle(request, async v => startConversation(v, await readJson(request)), { write: true });
}
