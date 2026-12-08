/**
 * POST /api/account/code — email a 6-digit sign-in code.
 * Body: { email, turnstile? }            to sign in or create an account
 *       { purpose: "verify" }            a fresh code for a signed-in member (sensitive changes)
 *
 * The reply is the same whether or not an account exists, so the form can't
 * be used to discover who is a member.
 */
import { NextRequest } from "next/server";
import { isEmailConfigured, sendEmail } from "@/src/lib/email";
import { escapeHtml } from "@/src/lib/escape-html";
import { checkRateLimit, getClientIp } from "@/src/lib/rate-limit";
import { normaliseEmail } from "@/src/lib/member-crypto";
import { accountSecret, CODE_TTL_SECONDS, currentMember, issueEmailCode } from "@/src/lib/members";
import { crossSite, devCodeAllowed, passesBotCheck, readJson, reply, tooManyWrongCodes, TOO_MANY_WRONG } from "@/src/lib/member-http";

export const dynamic = "force-dynamic";

function codeEmail(code: string, purpose: "signin" | "verify") {
  const minutes = CODE_TTL_SECONDS / 60;
  const lead = purpose === "verify"
    ? "Use this code to confirm a change to your sanctionnews.com account:"
    : "Use this code to sign in to sanctionnews.com:";
  const text = [
    lead,
    "",
    `    ${code}`,
    "",
    `It works once, for ${minutes} minutes.`,
    "If you didn't ask for it, you can ignore this email; nobody can sign in without the code.",
  ].join("\n");
  const html = `
    <p>${escapeHtml(lead)}</p>
    <p style="font-size:28px;font-weight:700;letter-spacing:6px;font-family:monospace;margin:18px 0">${code}</p>
    <p>It works once, for ${minutes} minutes.</p>
    <p style="color:#6b7280;font-size:13px">If you didn't ask for it, you can ignore this email; nobody can sign in without the code.</p>`;
  return { text, html };
}

export async function POST(request: NextRequest) {
  const refused = crossSite(request);
  if (refused) return refused;
  const secret = accountSecret();
  if (!secret) return reply({ error: "Member sign-in isn't switched on yet." }, 503);

  const body = await readJson(request);
  const purpose = body.purpose === "verify" ? "verify" : "signin";
  let email: string | null;
  if (purpose === "verify") {
    const signedIn = await currentMember(request);
    if (!signedIn) return reply({ error: "Please sign in again." }, 401);
    email = signedIn.member.email;
  } else {
    email = normaliseEmail(body.email);
    if (!email) return reply({ error: "Enter a valid email address." }, 400);
  }

  const ip = getClientIp(request);
  if (purpose === "signin" && !await passesBotCheck(body.turnstile, ip)) {
    return reply({ error: "Complete the security check, then try again." }, 400);
  }
  const ipOk = await checkRateLimit(`acct-code-ip:${ip}`, 10, 60 * 60, { failClosed: true });
  const emailOk = await checkRateLimit(`acct-code-email:${email}`, 4, 60 * 60, { failClosed: true });
  if (!ipOk || !emailOk) return reply({ error: "Too many codes requested. Wait a while, then try again." }, 429);
  if (await tooManyWrongCodes(email)) return reply({ error: TOO_MANY_WRONG }, 429);

  const dev = devCodeAllowed(request);
  if (!isEmailConfigured() && !dev) return reply({ error: "Email sign-in isn't set up yet. Use your authenticator app, or try later." }, 503);

  const code = await issueEmailCode(secret, email);
  if (dev) return reply({ ok: true, minutes: CODE_TTL_SECONDS / 60, devCode: code });

  const { text, html } = codeEmail(code, purpose);
  const sent = await sendEmail({
    to: email,
    subject: purpose === "verify" ? "Your sanctionnews.com confirmation code" : "Your sanctionnews.com sign-in code",
    text,
    html,
  });
  if (!sent.ok) {
    console.error("[account] code email failed:", sent.error?.slice(0, 200));
    return reply({ error: "We couldn't send the email just now. Try again in a minute." }, 502);
  }
  return reply({ ok: true, minutes: CODE_TTL_SECONDS / 60 });
}
