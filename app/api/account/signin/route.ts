/**
 * POST /api/account/signin — sign in (or create the account) with a code.
 * Body: { email, method: "email" | "app", code, remember }
 *   email — the 6-digit code from /api/account/code
 *   app   — the 6-digit code from a linked authenticator app
 * remember = "Keep me signed in on this device": a 90-day cookie, renewed on
 * each visit. Without it the cookie ends with the browser session (12 hours at most).
 */
import { NextRequest } from "next/server";
import { checkRateLimit, getClientIp } from "@/src/lib/rate-limit";
import { isSixDigitCode, normaliseEmail } from "@/src/lib/member-crypto";
import { sessionCookie } from "@/src/lib/member-session";
import { accountSecret, checkAppCode, checkEmailCode, createSession, signInByEmail, type Member } from "@/src/lib/members";
import { countWrongCode, crossSite, readJson, reply, tooManyWrongCodes, TOO_MANY_WRONG } from "@/src/lib/member-http";

export const dynamic = "force-dynamic";

const publicMember = (m: Member) => ({ email: m.email, displayName: m.displayName, hasAuthenticator: m.hasAuthenticator });

export async function POST(request: NextRequest) {
  const refused = crossSite(request);
  if (refused) return refused;
  const secret = accountSecret();
  if (!secret) return reply({ error: "Member sign-in isn't switched on yet." }, 503);

  const body = await readJson(request);
  const email = normaliseEmail(body.email);
  const method = body.method === "app" ? "app" : "email";
  const code = typeof body.code === "string" ? body.code.replace(/\s/g, "") : "";
  const remember = body.remember === true;
  if (!email) return reply({ error: "Enter a valid email address." }, 400);
  if (!isSixDigitCode(code)) return reply({ error: "Enter the 6-digit code." }, 400);

  if (!await checkRateLimit(`acct-signin-ip:${getClientIp(request)}`, 30, 15 * 60, { failClosed: true })) {
    return reply({ error: "Too many tries from this network. Wait 15 minutes." }, 429);
  }
  if (await tooManyWrongCodes(email)) return reply({ error: TOO_MANY_WRONG }, 429);

  let member: Member;
  if (method === "email") {
    const result = await checkEmailCode(secret, email, code);
    if (result.status === "expired") return reply({ error: "That code has expired or been used up. Ask for a new one." }, 400);
    if (result.status === "wrong") {
      await countWrongCode(email);
      const left = result.attemptsLeft;
      return reply({ error: left > 0 ? `That code isn't right. ${left} ${left === 1 ? "try" : "tries"} left.` : "That code isn't right. Ask for a new one." }, 400);
    }
    member = await signInByEmail(email);
  } else {
    const result = await checkAppCode(secret, email, code);
    if (result.status === "locked") return reply({ error: "Too many wrong app codes. Wait 15 minutes, or use an email code." }, 429);
    if (result.status !== "ok") {
      // "none" (no account or no app linked) looks the same as a wrong code.
      await countWrongCode(email);
      return reply({ error: "That code isn't right. Check the app shows sanctionnews.com, or use an email code." }, 400);
    }
    member = result.member;
  }

  if (member.status !== "active") return reply({ error: "This account is switched off. Contact us if you think that's a mistake." }, 403);
  const token = await createSession(member.id, remember, request.headers.get("user-agent"));
  return reply({ ok: true, member: publicMember(member) }, 200, [sessionCookie(token, remember)]);
}
