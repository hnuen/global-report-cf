import { NextRequest, NextResponse } from "next/server";
import { describeSchedule, loadMonitorSchedule, saveMonitorSchedule } from "@/src/lib/monitor-schedule";

export const dynamic = "force-dynamic";

function authorised(req: NextRequest): boolean {
  const secret = process.env.ADMIN_SECRET;
  return !!secret && req.headers.get("x-admin-secret") === secret;
}

const noStore = { "Cache-Control": "no-store" };

export async function GET(req: NextRequest) {
  if (!authorised(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  const schedule = await loadMonitorSchedule();
  return NextResponse.json({ schedule, summary: describeSchedule(schedule) }, { headers: noStore });
}

export async function PATCH(req: NextRequest) {
  if (!authorised(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  try {
    const schedule = await saveMonitorSchedule(await req.json());
    return NextResponse.json({ ok: true, schedule, summary: describeSchedule(schedule) }, { headers: noStore });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid schedule" }, { status: 400, headers: noStore });
  }
}
