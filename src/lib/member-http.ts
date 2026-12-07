/**
 * Shared plumbing for the /api/account/* routes: JSON replies that are never
 * cached, the signed-in check, cross-site refusal, daily wrong-code limits and
 * the optional Turnstile bot check.
 */
import { alertStateGet, alertStateIncrement } from "./alert-state.ts";
import { currentMember, DAILY_WRONG_CODES, type SignedIn } from "./members.ts";
import { clearedSessionCookie, isFresh, isSameOrigin, sessionCookie } from "./member-session.ts";

export function reply(body: unknown, status = 200, cookies: string[] = []): Response {
  const headers = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store" });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(JSON.stringify(body), { status, headers });
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const value = await request.json();
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export const crossSite = (request: Request) => isSameOrigin(request) ? null : reply({ error: "Refused: this request came from another site." }, 403);

/** The signed-in member, or a 401 reply that also clears a dead cookie. */
export async function requireMember(request: Request): Promise<SignedIn | Response> {
  const signedIn = await currentMember(request);
  return signedIn ?? reply({ error: "Please sign in again." }, 401, [clearedSessionCookie()]);
}

/** Re-send the cookie when a remembered session has just been extended. */
export const renewal = (signedIn: SignedIn) => signedIn.renewCookie ? [sessionCookie(signedIn.token, true)] : [];

/** Sensitive changes need a code entered in the last ten minutes. */
export function requireFreshCode(signedIn: SignedIn): Response | null {
  return isFresh(signedIn.session.verifiedAt, Math.floor(Date.now() / 1000))
    ? null
    : reply({ error: "For your security, enter a new code first.", needsCode: true }, 403, renewal(signedIn));
}

const wrongKey = (email: string) => `acct-wrong:${email}`;

export async function tooManyWrongCodes(email: string): Promise<boolean> {
  return Number(await alertStateGet(wrongKey(email)) ?? 0) >= DAILY_WRONG_CODES;
}

export async function countWrongCode(email: string): Promise<void> {
  await alertStateIncrement(wrongKey(email), 24 * 60 * 60);
}

export const TOO_MANY_WRONG = "Too many wrong codes for this email today. Try again tomorrow.";

export function turnstileSiteKey(): string | null {
  return process.env.TURNSTILE_SITE_KEY || null;
}

/** True when Turnstile is off (no secret set) or the token checks out. */
export async function passesBotCheck(token: unknown, ip: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (typeof token !== "string" || !token || token.length > 2048) return false;
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip && ip !== "unknown") body.set("remoteip", ip);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
    const data = await res.json() as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}

/** Local testing only: shows the code on screen when no email service is set up and the site runs on localhost. */
export function devCodeAllowed(request: Request): boolean {
  if (process.env.ACCOUNT_DEV_CODES !== "1" || process.env.RESEND_API_KEY) return false;
  const host = (request.headers.get("host") ?? "").toLowerCase();
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
}
