/**
 * Member accounts without passwords: D1 storage for members, emailed codes,
 * authenticator keys and sign-in sessions (tables in migrations/0003_members.sql).
 *
 * Server-only. Browser code talks to /api/account/* instead.
 */
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { D1Database } from "@cloudflare/workers-types";
import {
  base32Decode, base32Encode, constantTimeEqual, emailCodeHash, openText, otpauthUri,
  randomBytes, randomDigits, randomToken, sealText, sha256Hex, verifyTotp,
} from "./member-crypto.ts";
import { REMEMBER_SECONDS, SESSION_COOKIE, SHORT_SECONDS, TOUCH_SECONDS, readCookie } from "./member-session.ts";

export const CODE_TTL_SECONDS = 15 * 60;
export const CODE_MAX_ATTEMPTS = 5;
export const APP_MAX_FAILURES = 5;
export const APP_LOCK_SECONDS = 15 * 60;
/** Wrong codes (email or app) allowed per address per day before sign-in pauses until tomorrow. */
export const DAILY_WRONG_CODES = 10;
export const TOTP_ISSUER = "sanctionnews.com";

const nowSeconds = () => Math.floor(Date.now() / 1000);

async function db(): Promise<D1Database> {
  const { env } = await getCloudflareContext({ async: true });
  if (!env.ALERT_DB) throw new Error("Member accounts need the ALERT_DB database");
  return env.ALERT_DB;
}

/** Key for code hashes and sealed authenticator keys: the Cloudflare secret ACCOUNT_SECRET (32+ characters). */
export function accountSecret(): string | null {
  const secret = process.env.ACCOUNT_SECRET;
  return secret && secret.length >= 32 ? secret : null;
}

export interface Member {
  id: string;
  email: string;
  displayName: string | null;
  status: "active" | "disabled";
  hasAuthenticator: boolean;
  createdAt: number;
  lastLoginAt: number | null;
}

interface MemberRow {
  id: string;
  email: string;
  display_name: string | null;
  status: string;
  totp_secret: string | null;
  totp_pending: string | null;
  totp_last_step: number | null;
  totp_failures: number;
  totp_locked_until: number | null;
  created_at: number;
  last_login_at: number | null;
}

const toMember = (row: MemberRow): Member => ({
  id: row.id,
  email: row.email,
  displayName: row.display_name,
  status: row.status === "disabled" ? "disabled" : "active",
  hasAuthenticator: !!row.totp_secret,
  createdAt: row.created_at,
  lastLoginAt: row.last_login_at,
});

async function memberRowByEmail(email: string): Promise<MemberRow | null> {
  return (await db()).prepare("SELECT * FROM member WHERE email = ?1").bind(email).first<MemberRow>();
}

async function memberRowById(id: string): Promise<MemberRow | null> {
  return (await db()).prepare("SELECT * FROM member WHERE id = ?1").bind(id).first<MemberRow>();
}

// ── Emailed codes ────────────────────────────────────────────────────────────

/** New 6-digit code for this address; any earlier code for it stops working. Only its hash is stored. */
export async function issueEmailCode(secret: string, email: string): Promise<string> {
  const database = await db();
  const code = randomDigits(6);
  const now = nowSeconds();
  await database.batch([
    database.prepare("DELETE FROM member_code WHERE email = ?1 OR expires_at <= ?2").bind(email, now),
    database.prepare("INSERT INTO member_code (id, email, code_hash, attempts, expires_at, created_at) VALUES (?1, ?2, ?3, 0, ?4, ?5)")
      .bind(crypto.randomUUID(), email, await emailCodeHash(secret, email, code), now + CODE_TTL_SECONDS, now),
  ]);
  return code;
}

export type EmailCodeResult = { status: "ok" } | { status: "wrong"; attemptsLeft: number } | { status: "expired" };

/** A correct code is used up at once; five wrong tries end it. */
export async function checkEmailCode(secret: string, email: string, code: string): Promise<EmailCodeResult> {
  const database = await db();
  const row = await database.prepare(
    "SELECT id, code_hash, attempts FROM member_code WHERE email = ?1 AND expires_at > ?2 ORDER BY created_at DESC LIMIT 1",
  ).bind(email, nowSeconds()).first<{ id: string; code_hash: string; attempts: number }>();
  if (!row || row.attempts >= CODE_MAX_ATTEMPTS) return { status: "expired" };
  if (constantTimeEqual(row.code_hash, await emailCodeHash(secret, email, code))) {
    await database.prepare("DELETE FROM member_code WHERE email = ?1").bind(email).run();
    return { status: "ok" };
  }
  await database.prepare("UPDATE member_code SET attempts = attempts + 1 WHERE id = ?1").bind(row.id).run();
  return { status: "wrong", attemptsLeft: Math.max(0, CODE_MAX_ATTEMPTS - row.attempts - 1) };
}

// ── Members ──────────────────────────────────────────────────────────────────

/** Signs in (and on first use creates) the member for a proven address. Disabled accounts are returned unchanged. */
export async function signInByEmail(email: string): Promise<Member> {
  const existing = await memberRowByEmail(email);
  if (existing?.status === "disabled") return toMember(existing);
  const now = nowSeconds();
  await (await db()).prepare(
    "INSERT INTO member (id, email, status, created_at, last_login_at) VALUES (?1, ?2, 'active', ?3, ?3) " +
    "ON CONFLICT(email) DO UPDATE SET last_login_at = excluded.last_login_at",
  ).bind(crypto.randomUUID(), email, now).run();
  const row = await memberRowByEmail(email);
  if (!row) throw new Error("Member could not be saved");
  return toMember(row);
}

export async function updateDisplayName(memberId: string, displayName: string | null): Promise<void> {
  await (await db()).prepare("UPDATE member SET display_name = ?2 WHERE id = ?1").bind(memberId, displayName).run();
}

export async function deleteMember(memberId: string): Promise<void> {
  const database = await db();
  await database.batch([
    database.prepare("DELETE FROM member_session WHERE member_id = ?1").bind(memberId),
    database.prepare("DELETE FROM member WHERE id = ?1").bind(memberId),
  ]);
}

// ── Authenticator app ────────────────────────────────────────────────────────

export type AppCodeResult = { status: "ok"; member: Member } | { status: "wrong" | "locked" | "none" };

/** Checks an app code for this address. Five wrong codes pause app sign-in for 15 minutes. */
export async function checkAppCode(secret: string, email: string, code: string): Promise<AppCodeResult> {
  const row = await memberRowByEmail(email);
  if (!row?.totp_secret) return { status: "none" };
  const now = nowSeconds();
  if (row.totp_locked_until && row.totp_locked_until > now) return { status: "locked" };
  const key = base32Decode(await openText(secret, row.totp_secret));
  const step = await verifyTotp(key, code, now, row.totp_last_step);
  const database = await db();
  if (step === null) {
    const failures = row.totp_failures + 1;
    const lock = failures >= APP_MAX_FAILURES;
    await database.prepare("UPDATE member SET totp_failures = ?2, totp_locked_until = ?3 WHERE id = ?1")
      .bind(row.id, lock ? 0 : failures, lock ? now + APP_LOCK_SECONDS : null).run();
    return { status: lock ? "locked" : "wrong" };
  }
  await database.prepare(
    "UPDATE member SET totp_last_step = ?2, totp_failures = 0, totp_locked_until = NULL, last_login_at = ?3 WHERE id = ?1",
  ).bind(row.id, step, now).run();
  return { status: "ok", member: toMember({ ...row, last_login_at: now }) };
}

/** Starts linking an app: a new key waits until the member types its first code. */
export async function beginAuthenticator(secret: string, member: Member): Promise<{ key: string; uri: string }> {
  const key = base32Encode(randomBytes(20));
  await (await db()).prepare("UPDATE member SET totp_pending = ?2 WHERE id = ?1").bind(member.id, await sealText(secret, key)).run();
  return { key, uri: otpauthUri(key, member.email, TOTP_ISSUER) };
}

export async function confirmAuthenticator(secret: string, memberId: string, code: string): Promise<boolean> {
  const row = await memberRowById(memberId);
  if (!row?.totp_pending) return false;
  const step = await verifyTotp(base32Decode(await openText(secret, row.totp_pending)), code, nowSeconds(), null);
  if (step === null) return false;
  await (await db()).prepare(
    "UPDATE member SET totp_secret = totp_pending, totp_pending = NULL, totp_last_step = ?2, totp_failures = 0, totp_locked_until = NULL WHERE id = ?1",
  ).bind(memberId, step).run();
  return true;
}

export async function removeAuthenticator(memberId: string): Promise<void> {
  await (await db()).prepare(
    "UPDATE member SET totp_secret = NULL, totp_pending = NULL, totp_last_step = NULL, totp_failures = 0, totp_locked_until = NULL WHERE id = ?1",
  ).bind(memberId).run();
}

// ── Sessions ─────────────────────────────────────────────────────────────────

export interface MemberSession {
  idHash: string;
  remember: boolean;
  createdAt: number;
  expiresAt: number;
  lastSeenAt: number;
  verifiedAt: number;
  userAgent: string | null;
}

export interface SignedIn {
  member: Member;
  session: MemberSession;
  /** The raw cookie token, to re-send the cookie when a remembered session slides forward. */
  token: string;
  renewCookie: boolean;
}

/** Creates a session and returns the token for the cookie. Also clears out expired sessions and codes. */
export async function createSession(memberId: string, remember: boolean, userAgent: string | null): Promise<string> {
  const database = await db();
  const token = randomToken();
  const now = nowSeconds();
  await database.batch([
    database.prepare("DELETE FROM member_session WHERE expires_at <= ?1").bind(now),
    database.prepare("DELETE FROM member_code WHERE expires_at <= ?1").bind(now),
    database.prepare(
      "INSERT INTO member_session (id_hash, member_id, remember, created_at, expires_at, last_seen_at, verified_at, user_agent) " +
      "VALUES (?1, ?2, ?3, ?4, ?5, ?4, ?4, ?6)",
    ).bind(await sha256Hex(token), memberId, remember ? 1 : 0, now, now + (remember ? REMEMBER_SECONDS : SHORT_SECONDS), userAgent?.slice(0, 200) || null),
  ]);
  return token;
}

type SessionJoinRow = MemberRow & {
  id_hash: string; remember: number; s_created_at: number; expires_at: number;
  last_seen_at: number; verified_at: number; user_agent: string | null;
};

/** The signed-in member for this request, or null. Slides a remembered session forward at most hourly. */
export async function currentMember(request: Request): Promise<SignedIn | null> {
  const token = readCookie(request.headers.get("cookie"), SESSION_COOKIE);
  if (!token || token.length > 100) return null;
  const idHash = await sha256Hex(token);
  const database = await db();
  const now = nowSeconds();
  const row = await database.prepare(
    "SELECT m.*, s.id_hash, s.remember, s.created_at AS s_created_at, s.expires_at, s.last_seen_at, s.verified_at, s.user_agent " +
    "FROM member_session s JOIN member m ON m.id = s.member_id WHERE s.id_hash = ?1 AND s.expires_at > ?2",
  ).bind(idHash, now).first<SessionJoinRow>();
  if (!row || row.status !== "active") return null;

  let expiresAt = row.expires_at;
  let lastSeenAt = row.last_seen_at;
  let renewCookie = false;
  if (now - row.last_seen_at >= TOUCH_SECONDS) {
    lastSeenAt = now;
    if (row.remember) {
      expiresAt = now + REMEMBER_SECONDS;
      renewCookie = true;
    }
    await database.prepare("UPDATE member_session SET last_seen_at = ?2, expires_at = ?3 WHERE id_hash = ?1").bind(idHash, now, expiresAt).run();
  }
  return {
    member: toMember(row),
    session: {
      idHash, remember: !!row.remember, createdAt: row.s_created_at, expiresAt, lastSeenAt,
      verifiedAt: row.verified_at, userAgent: row.user_agent,
    },
    token,
    renewCookie,
  };
}

export async function markSessionVerified(idHash: string): Promise<void> {
  await (await db()).prepare("UPDATE member_session SET verified_at = ?2 WHERE id_hash = ?1").bind(idHash, nowSeconds()).run();
}

export async function endSession(idHash: string): Promise<void> {
  await (await db()).prepare("DELETE FROM member_session WHERE id_hash = ?1").bind(idHash).run();
}

export async function endAllSessions(memberId: string): Promise<number> {
  const result = await (await db()).prepare("DELETE FROM member_session WHERE member_id = ?1").bind(memberId).run();
  return result.meta.changes ?? 0;
}

export interface DeviceSession { current: boolean; remember: boolean; createdAt: number; lastSeenAt: number; expiresAt: number; userAgent: string | null }

export async function listSessions(memberId: string, currentHash: string): Promise<DeviceSession[]> {
  const { results } = await (await db()).prepare(
    "SELECT id_hash, remember, created_at, last_seen_at, expires_at, user_agent FROM member_session WHERE member_id = ?1 AND expires_at > ?2 ORDER BY last_seen_at DESC LIMIT 20",
  ).bind(memberId, nowSeconds()).all<{ id_hash: string; remember: number; created_at: number; last_seen_at: number; expires_at: number; user_agent: string | null }>();
  return results.map(r => ({
    current: r.id_hash === currentHash, remember: !!r.remember, createdAt: r.created_at,
    lastSeenAt: r.last_seen_at, expiresAt: r.expires_at, userAgent: r.user_agent,
  }));
}

// ── Admin ────────────────────────────────────────────────────────────────────

export type MemberListing = Member & { devices: number };

export async function listMembers(): Promise<MemberListing[]> {
  const { results } = await (await db()).prepare(
    "SELECT m.*, (SELECT COUNT(*) FROM member_session s WHERE s.member_id = m.id AND s.expires_at > ?1) AS devices " +
    "FROM member m ORDER BY m.created_at DESC LIMIT 1000",
  ).bind(nowSeconds()).all<MemberRow & { devices: number }>();
  return results.map(row => ({ ...toMember(row), devices: Number(row.devices) || 0 }));
}

/** Disabling also signs the member out everywhere. */
export async function setMemberStatus(memberId: string, status: "active" | "disabled"): Promise<boolean> {
  const result = await (await db()).prepare("UPDATE member SET status = ?2 WHERE id = ?1").bind(memberId, status).run();
  if (status === "disabled") await endAllSessions(memberId);
  return (result.meta.changes ?? 0) > 0;
}
