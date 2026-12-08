/**
 * /api/forum/blocks — members you have blocked (block and unblock from their profile).
 */
import { NextRequest } from "next/server";
import { handle } from "@/src/lib/forum-http";
import { listBlocks } from "@/src/lib/forum-messages";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return handle(request, v => listBlocks(v));
}
