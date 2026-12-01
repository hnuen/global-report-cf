import { NextResponse, type NextRequest } from "next/server";

/**
 * Canonical-host redirect for the sanctionnews.com move.
 *
 * Inactive until CANONICAL_HOST is set in Cloudflare Pages env vars
 * (e.g. CANONICAL_HOST=sanctionnews.com). Once set, human page views on any
 * other host (www., *.pages.dev) get a 301 to the canonical host.
 *
 * Deliberately NOT redirected: /api/* (GitHub Actions POSTs to APP_URL with
 * secrets — a redirect would break them), /_next/* static assets, and
 * non-GET/HEAD requests.
 */
export function middleware(request: NextRequest) {
  const canonical = process.env.CANONICAL_HOST;
  if (!canonical) return NextResponse.next();
  if (request.method !== "GET" && request.method !== "HEAD") return NextResponse.next();

  const url = request.nextUrl;
  const host = (request.headers.get("host") ?? url.host).toLowerCase();
  if (host === canonical.toLowerCase()) return NextResponse.next();
  // Leave preview deployments (<hash>.global-report-cf.pages.dev) reachable.
  if (/^[a-z0-9-]+\.global-report-cf\.pages\.dev$/.test(host)) return NextResponse.next();

  const target = new URL(url.pathname + url.search, `https://${canonical}`);
  return NextResponse.redirect(target, 301);
}

export const config = {
  matcher: ["/((?!api/|_next/|favicon.ico|robots.txt|sitemap.xml).*)"],
};
