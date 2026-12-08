/**
 * Sign-in cookie and request checks for member accounts. Pure, so tests can
 * cover the exact cookie the browser receives.
 *
 * The cookie holds only a random token; D1 stores its SHA-256, so a database
 * leak does not hand out live sessions, and every session can be ended from
 * the server ("sign out on all devices", suspensions).
 */

/** __Host- prefix: the browser only accepts it over HTTPS, for this exact host, on path "/". */
export const SESSION_COOKIE = "__Host-sn_member";

/** "Keep me signed in on this device": 90 days, renewed as the member keeps visiting. */
export const REMEMBER_SECONDS = 90 * 24 * 60 * 60;
/** Not ticked: a browser-session cookie, and the server ends the session after 12 hours regardless. */
export const SHORT_SECONDS = 12 * 60 * 60;
/** Sensitive changes (authenticator, account deletion) need a code entered this recently. */
export const FRESH_SECONDS = 10 * 60;
/** Write the "last seen" time (and slide a remembered session) at most this often. */
export const TOUCH_SECONDS = 60 * 60;

export function sessionCookie(token: string, remember: boolean): string {
  return [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
    ...(remember ? [`Max-Age=${REMEMBER_SECONDS}`] : []),
  ].join("; ");
}

export const clearedSessionCookie = () => `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export function readCookie(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      const value = part.slice(index + 1).trim();
      return value || null;
    }
  }
  return null;
}

/**
 * Refuse state-changing requests sent from another site. SameSite=Lax already
 * keeps the cookie off cross-site POSTs; this is the second lock. Requests
 * without an Origin header (non-browser clients) carry no cookie from here.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const host = (request.headers.get("host") ?? new URL(request.url).host).toLowerCase();
    return originHost === host;
  } catch {
    return false;
  }
}

export const isFresh = (verifiedAt: number, nowSeconds: number) => nowSeconds - verifiedAt <= FRESH_SECONDS;
