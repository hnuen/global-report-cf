/**
 * POST /api/account/signout — sign out this device, or every device with
 * { everywhere: true }. Always clears this browser's cookie.
 */
import { NextRequest } from "next/server";
import { clearedSessionCookie } from "@/src/lib/member-session";
import { currentMember, endAllSessions, endSession } from "@/src/lib/members";
import { crossSite, readJson, reply } from "@/src/lib/member-http";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const refused = crossSite(request);
  if (refused) return refused;
  const body = await readJson(request);
  const signedIn = await currentMember(request);
  let ended = 0;
  if (signedIn) {
    if (body.everywhere === true) ended = await endAllSessions(signedIn.member.id);
    else { await endSession(signedIn.session.idHash); ended = 1; }
  }
  return reply({ ok: true, ended }, 200, [clearedSessionCookie()]);
}
