/**
 * /api/admin/analytics — visitor analytics report for the admin dashboard.
 *
 * Gated by ADMIN_SECRET (x-admin-secret header), same fail-closed pattern as
 * /api/admin/subscribers: an unset ADMIN_SECRET authorizes nobody. The report
 * is aggregate only (counts + country/city tallies); it contains no PII.
 *   ?days=7|30|90       the last N days
 *   ?day=YYYY-MM-DD     one calendar day: hours, countries, cities
 */
import { NextRequest, NextResponse } from "next/server";
import { getDayReport, getReport } from "@/src/lib/analytics";
import { addDays, isDate, reportTimeZone, zonedDate } from "@/src/lib/analytics-days";

export const dynamic = "force-dynamic";

function isAuthorised(req: NextRequest): boolean {
  const secret = process.env.ADMIN_SECRET;
  if (!secret) return false;
  return req.headers.get("x-admin-secret") === secret;
}

export async function GET(req: NextRequest) {
  if (!isAuthorised(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const url = new URL(req.url);
  // ?day=YYYY-MM-DD: one calendar day (New York time); otherwise the last ?days=N days.
  const day = url.searchParams.get("day");
  if (day !== null) {
    const today = zonedDate(Date.now(), reportTimeZone(process.env.ANALYTICS_TIME_ZONE));
    if (!isDate(day) || day > addDays(today, 1) || day < addDays(today, -800)) {
      return NextResponse.json({ error: "Choose a day in the last two years, written YYYY-MM-DD." }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json(await getDayReport(day), { headers: { "Cache-Control": "no-store" } });
  }
  const days = Math.min(90, Math.max(1, Number(url.searchParams.get("days")) || 30));
  const report = await getReport(days);
  return NextResponse.json(report, { headers: { "Cache-Control": "no-store" } });
}
