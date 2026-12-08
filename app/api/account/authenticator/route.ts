/**
 * /api/account/authenticator — link or remove an authenticator app.
 *   POST    start linking (needs a fresh code): returns the key and otpauth:// link for the QR code
 *   PUT     { code } finish linking with the first code the app shows
 *   DELETE  remove the app (needs a fresh code); email codes keep working
 */
import { NextRequest } from "next/server";
import { checkRateLimit } from "@/src/lib/rate-limit";
import { isSixDigitCode } from "@/src/lib/member-crypto";
import { accountSecret, beginAuthenticator, confirmAuthenticator, removeAuthenticator } from "@/src/lib/members";
import { crossSite, readJson, renewal, reply, requireFreshCode, requireMember } from "@/src/lib/member-http";

export const dynamic = "force-dynamic";

async function signedInWithSecret(request: NextRequest) {
  const refused = crossSite(request);
  if (refused) return { response: refused };
  const secret = accountSecret();
  if (!secret) return { response: reply({ error: "Member sign-in isn't switched on yet." }, 503) };
  const signedIn = await requireMember(request);
  if (signedIn instanceof Response) return { response: signedIn };
  return { secret, signedIn };
}

export async function POST(request: NextRequest) {
  const ctx = await signedInWithSecret(request);
  if ("response" in ctx) return ctx.response;
  const stale = requireFreshCode(ctx.signedIn);
  if (stale) return stale;
  const { key, uri } = await beginAuthenticator(ctx.secret, ctx.signedIn.member);
  return reply({ key, uri }, 200, renewal(ctx.signedIn));
}

export async function PUT(request: NextRequest) {
  const ctx = await signedInWithSecret(request);
  if ("response" in ctx) return ctx.response;
  const body = await readJson(request);
  const code = typeof body.code === "string" ? body.code.replace(/\s/g, "") : "";
  if (!isSixDigitCode(code)) return reply({ error: "Enter the 6-digit code from the app." }, 400);
  if (!await checkRateLimit(`acct-app-link:${ctx.signedIn.member.id}`, 10, 15 * 60, { failClosed: true })) {
    return reply({ error: "Too many tries. Wait 15 minutes." }, 429);
  }
  if (!await confirmAuthenticator(ctx.secret, ctx.signedIn.member.id, code)) {
    return reply({ error: "That code doesn't match. Check the phone's clock is set automatically, then try the newest code." }, 400);
  }
  return reply({ ok: true }, 200, renewal(ctx.signedIn));
}

export async function DELETE(request: NextRequest) {
  const ctx = await signedInWithSecret(request);
  if ("response" in ctx) return ctx.response;
  const stale = requireFreshCode(ctx.signedIn);
  if (stale) return stale;
  await removeAuthenticator(ctx.signedIn.member.id);
  return reply({ ok: true }, 200, renewal(ctx.signedIn));
}
