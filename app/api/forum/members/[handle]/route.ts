/**
 * /api/forum/members/:handle
 *   GET   a member's public profile, badges and recent posts
 *   POST  { action: "block" | "unblock" }
 */
import { NextRequest } from "next/server";
import { handle, readJson } from "@/src/lib/forum-http";
import { memberProfile } from "@/src/lib/forum-content";
import { setBlock } from "@/src/lib/forum-messages";
import { ForumError } from "@/src/lib/forum-store";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ handle: string }> };

export async function GET(request: NextRequest, { params }: Context) {
  const name = decodeURIComponent((await params).handle);
  return handle(request, v => memberProfile(v, name));
}

export async function POST(request: NextRequest, { params }: Context) {
  const name = decodeURIComponent((await params).handle);
  return handle(request, async v => {
    const body = await readJson(request);
    if (body.action !== "block" && body.action !== "unblock") throw new ForumError("Unknown action.");
    return setBlock(v, name, body.action === "block");
  }, { write: true });
}
