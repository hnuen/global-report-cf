/**
 * Admin console → Forum. Needs ADMIN_SECRET in the x-admin-secret header;
 * refuses everything when it is unset.
 *   GET   ?view=overview (default)       settings, categories, counts
 *   GET   ?view=people                   everyone in the forum, with email
 *   GET   ?view=grants&category=ID       who has been let into a category
 *   PUT   settings (see validateForumSettings in src/lib/forum-rules.ts)
 *   POST  { action: "saveCategory", id?, slug, name, description, group, position, readAccess, postAccess, archived }
 *         { action: "grant", categoryId, email | memberId, days? }
 *         { action: "revoke", categoryId, memberId }
 *         { action: "preapprove", email }
 *         { action: "findMember", email }   the account id, to give a role before they join
 */
import { NextRequest, NextResponse } from "next/server";
import { adminOverview, adminPeople, categoryGrants, grantAccess, memberIdByEmail, preapprove, revokeAccess, saveCategory } from "@/src/lib/forum-moderation";
import { ensureForumMember, ForumError, loadForumSettings, saveForumSettings, type StaffActor } from "@/src/lib/forum-store";

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };
const ADMIN: StaffActor = { kind: "admin" };

function isAuthorised(req: NextRequest): boolean {
  const secret = process.env.ADMIN_SECRET;
  return !!secret && req.headers.get("x-admin-secret") === secret;
}

async function run(fn: () => Promise<unknown>) {
  try {
    return NextResponse.json(await fn(), { headers: noStore });
  } catch (error) {
    if (error instanceof ForumError) return NextResponse.json({ error: error.message }, { status: error.status, headers: noStore });
    const text = String(error);
    console.error("[admin/forum]", text.slice(0, 300));
    const missing = /no such table/i.test(text);
    return NextResponse.json(
      { error: missing ? "Forum tables are missing: apply migration 0004 to the D1 database." : text.startsWith("Error: ") ? text.slice(7) : "Could not complete that." },
      { status: missing ? 500 : 400, headers: noStore },
    );
  }
}

export async function GET(req: NextRequest) {
  if (!isAuthorised(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  const q = req.nextUrl.searchParams;
  return run(async () => {
    const settings = await loadForumSettings();
    switch (q.get("view")) {
      case "people": return adminPeople(settings);
      case "grants": return categoryGrants(q.get("category"));
      default: return adminOverview(settings);
    }
  });
}

export async function PUT(req: NextRequest) {
  if (!isAuthorised(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  const body = await req.json().catch(() => null);
  return run(async () => ({ settings: await saveForumSettings(body) }));
}

export async function POST(req: NextRequest) {
  if (!isAuthorised(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  return run(async () => {
    switch (body.action) {
      case "saveCategory": return saveCategory(ADMIN, body);
      case "grant": return grantAccess(ADMIN, body);
      case "revoke": return revokeAccess(ADMIN, body);
      case "preapprove": return preapprove(ADMIN, body.email);
      case "findMember": {
        const memberId = await memberIdByEmail(body.email);
        await ensureForumMember(memberId);
        return { memberId };
      }
      default: throw new ForumError("Unknown action.");
    }
  });
}
