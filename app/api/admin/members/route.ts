/**
 * Admin view of member accounts (app/admin, Members section).
 *   GET   list members
 *   POST  { id, action: "signout" | "disable" | "enable" }
 * Needs ADMIN_SECRET in the x-admin-secret header; refuses everything when it is unset.
 */
import { NextRequest, NextResponse } from "next/server";
import { endAllSessions, listMembers, setMemberStatus } from "@/src/lib/members";

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

function isAuthorised(req: NextRequest): boolean {
  const secret = process.env.ADMIN_SECRET;
  return !!secret && req.headers.get("x-admin-secret") === secret;
}

export async function GET(req: NextRequest) {
  if (!isAuthorised(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  try {
    return NextResponse.json({ members: await listMembers() }, { headers: noStore });
  } catch (error) {
    const missing = /no such table/i.test(String(error));
    return NextResponse.json(
      { error: missing ? "Member tables are missing: apply migration 0003 to the D1 database." : "Could not load members." },
      { status: 500, headers: noStore },
    );
  }
}

export async function POST(req: NextRequest) {
  if (!isAuthorised(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  const body = await req.json().catch(() => ({})) as { id?: unknown; action?: unknown };
  if (typeof body.id !== "string" || !body.id) return NextResponse.json({ error: "Missing id" }, { status: 400, headers: noStore });
  if (body.action === "signout") {
    const ended = await endAllSessions(body.id);
    return NextResponse.json({ ok: true, ended }, { headers: noStore });
  }
  if (body.action === "disable" || body.action === "enable") {
    const ok = await setMemberStatus(body.id, body.action === "disable" ? "disabled" : "active");
    return ok
      ? NextResponse.json({ ok: true }, { headers: noStore })
      : NextResponse.json({ error: "Not found" }, { status: 404, headers: noStore });
  }
  return NextResponse.json({ error: "Unknown action" }, { status: 400, headers: noStore });
}
