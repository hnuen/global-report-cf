/**
 * Shared plumbing for /api/forum/* routes: same-site checks on writes, the
 * viewer, readable error messages, and the admin-console check for staff
 * routes. Replies are never cached and re-send a sliding sign-in cookie.
 */
import { crossSite, readJson, renewal, reply } from "./member-http.ts";
import { ForumError, loadForumSettings, loadViewer, type StaffActor, type Viewer } from "./forum-store.ts";

export { readJson };

export function send(body: unknown, v: Viewer | null, status = 200): Response {
  return reply(body, status, v?.signedIn ? renewal(v.signedIn) : []);
}

function failure(error: unknown, v: Viewer | null): Response {
  if (error instanceof ForumError) return send({ error: error.message }, v, error.status);
  const text = String(error);
  console.error("[forum]", text.slice(0, 300));
  if (/no such table/i.test(text)) return send({ error: "The forum tables are missing: apply migration 0004 to the D1 database." }, v, 500);
  return send({ error: "Something went wrong. Please try again." }, v, 500);
}

interface HandleOptions {
  /** Refuse requests from other sites (every POST, PATCH and DELETE). */
  write?: boolean;
  /** Answer even when the forum is off for this viewer (status checks). */
  allowClosed?: boolean;
}

/** Runs a member-facing forum handler. */
export async function handle(request: Request, fn: (v: Viewer) => Promise<unknown>, options: HandleOptions = {}): Promise<Response> {
  if (options.write) {
    const refused = crossSite(request);
    if (refused) return refused;
  }
  let viewer: Viewer | null = null;
  try {
    viewer = await loadViewer(request);
    if (!viewer.visible && !options.allowClosed) return send({ error: "The forum isn't open.", closed: true }, viewer, 404);
    const result = await fn(viewer);
    return result instanceof Response ? result : send(result ?? { ok: true }, viewer);
  } catch (error) {
    return failure(error, viewer);
  }
}

/** True when the request carries the admin console's password (the ADMIN_SECRET Cloudflare secret). */
export function isAdminConsole(request: Request, adminSecret: string | undefined): boolean {
  return !!adminSecret && request.headers.get("x-admin-secret") === adminSecret;
}

/**
 * Runs a staff handler: the admin console (x-admin-secret = ADMIN_SECRET) or a
 * forum moderator or admin signed in as a member. Anyone else gets 403.
 */
export async function handleStaff(
  request: Request,
  adminSecret: string | undefined,
  fn: (actor: StaffActor, settings: Awaited<ReturnType<typeof loadForumSettings>>) => Promise<unknown>,
  options: { write?: boolean } = {},
): Promise<Response> {
  if (isAdminConsole(request, adminSecret)) {
    try {
      const result = await fn({ kind: "admin" }, await loadForumSettings());
      return send(result ?? { ok: true }, null);
    } catch (error) {
      return failure(error, null);
    }
  }
  if (request.headers.get("x-admin-secret")) return send({ error: "Unauthorized" }, null, 401);
  return handle(request, async viewer => {
    if (!viewer.staff || !viewer.joined) throw new ForumError("Only moderators can do that.", 403);
    return fn({ kind: "member", viewer }, viewer.settings);
  }, { write: options.write, allowClosed: true });
}

export function numberParam(value: string | null | undefined): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : 0;
}
