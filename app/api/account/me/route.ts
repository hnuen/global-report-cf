/**
 * /api/account/me — the signed-in member.
 *   GET     profile, this device's sign-in, other signed-in devices
 *   PATCH   { displayName }
 *   DELETE  delete the account (needs a code entered in the last ten minutes)
 */
import { NextRequest } from "next/server";
import { isFresh, clearedSessionCookie } from "@/src/lib/member-session";
import { deleteMember, listSessions, updateDisplayName } from "@/src/lib/members";
import { crossSite, readJson, renewal, reply, requireFreshCode, requireMember } from "@/src/lib/member-http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const signedIn = await requireMember(request);
  if (signedIn instanceof Response) return signedIn;
  const { member, session } = signedIn;
  return reply({
    member: {
      email: member.email,
      displayName: member.displayName,
      hasAuthenticator: member.hasAuthenticator,
      createdAt: member.createdAt,
    },
    session: {
      remember: session.remember,
      expiresAt: session.expiresAt,
      fresh: isFresh(session.verifiedAt, Math.floor(Date.now() / 1000)),
    },
    devices: await listSessions(member.id, session.idHash),
  }, 200, renewal(signedIn));
}

export async function PATCH(request: NextRequest) {
  const refused = crossSite(request);
  if (refused) return refused;
  const signedIn = await requireMember(request);
  if (signedIn instanceof Response) return signedIn;
  const body = await readJson(request);
  if (body.displayName !== null && typeof body.displayName !== "string") return reply({ error: "Display name must be text." }, 400);
  const name = typeof body.displayName === "string" ? body.displayName.replace(/\s+/g, " ").trim() : "";
  if (name.length > 60) return reply({ error: "Keep the display name to 60 characters." }, 400);
  if (/[<>]/.test(name)) return reply({ error: "Display names can't contain < or >." }, 400);
  await updateDisplayName(signedIn.member.id, name || null);
  return reply({ ok: true, displayName: name || null }, 200, renewal(signedIn));
}

export async function DELETE(request: NextRequest) {
  const refused = crossSite(request);
  if (refused) return refused;
  const signedIn = await requireMember(request);
  if (signedIn instanceof Response) return signedIn;
  const stale = requireFreshCode(signedIn);
  if (stale) return stale;
  await deleteMember(signedIn.member.id);
  return reply({ ok: true }, 200, [clearedSessionCookie()]);
}
