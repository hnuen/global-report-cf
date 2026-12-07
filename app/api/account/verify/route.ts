/**
 * POST /api/account/verify — enter a fresh code before a sensitive change
 * (linking or removing the authenticator app, deleting the account).
 * Body: { method: "email" | "app", code }. Email codes come from
 * /api/account/code with { purpose: "verify" }.
 */
import { NextRequest } from "next/server";
import { checkRateLimit } from "@/src/lib/rate-limit";
import { isSixDigitCode } from "@/src/lib/member-crypto";
import { accountSecret, checkAppCode, checkEmailCode, markSessionVerified } from "@/src/lib/members";
import { countWrongCode, crossSite, readJson, renewal, reply, requireMember, tooManyWrongCodes, TOO_MANY_WRONG } from "@/src/lib/member-http";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const refused = crossSite(request);
  if (refused) return refused;
  const secret = accountSecret();
  if (!secret) return reply({ error: "Member sign-in isn't switched on yet." }, 503);
  const signedIn = await requireMember(request);
  if (signedIn instanceof Response) return signedIn;
  const { member, session } = signedIn;

  const body = await readJson(request);
  const code = typeof body.code === "string" ? body.code.replace(/\s/g, "") : "";
  if (!isSixDigitCode(code)) return reply({ error: "Enter the 6-digit code." }, 400);
  if (!await checkRateLimit(`acct-verify:${member.id}`, 10, 15 * 60, { failClosed: true })) {
    return reply({ error: "Too many tries. Wait 15 minutes." }, 429);
  }
  if (await tooManyWrongCodes(member.email)) return reply({ error: TOO_MANY_WRONG }, 429);

  let ok = false;
  if (body.method === "app") {
    const result = await checkAppCode(secret, member.email, code);
    if (result.status === "locked") return reply({ error: "Too many wrong app codes. Wait 15 minutes, or use an email code." }, 429);
    ok = result.status === "ok";
  } else {
    const result = await checkEmailCode(secret, member.email, code);
    if (result.status === "expired") return reply({ error: "That code has expired or been used up. Ask for a new one." }, 400);
    ok = result.status === "ok";
  }
  if (!ok) {
    await countWrongCode(member.email);
    return reply({ error: "That code isn't right." }, 400);
  }
  await markSessionVerified(session.idHash);
  return reply({ ok: true }, 200, renewal(signedIn));
}
