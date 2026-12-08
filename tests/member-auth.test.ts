import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  base32Decode, base32Encode, constantTimeEqual, emailCodeHash, hotp, isSixDigitCode, normaliseEmail,
  openText, otpauthUri, randomDigits, sealText, totp, totpStep, verifyTotp,
} from "../src/lib/member-crypto.ts";
import {
  clearedSessionCookie, FRESH_SECONDS, isFresh, isSameOrigin, readCookie, REMEMBER_SECONDS, SESSION_COOKIE, sessionCookie,
} from "../src/lib/member-session.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const RFC_SECRET = new TextEncoder().encode("12345678901234567890");

test("base32 matches RFC 4648 and round-trips", () => {
  assert.equal(base32Encode(new TextEncoder().encode("foobar")), "MZXW6YTBOI");
  assert.equal(new TextDecoder().decode(base32Decode("MZXW6YTBOI======")), "foobar");
  const key = new Uint8Array(20).map((_, i) => (i * 37 + 11) % 256);
  assert.deepEqual(base32Decode(base32Encode(key)), key);
  assert.deepEqual(base32Decode("mzxw 6ytb oi"), new TextEncoder().encode("foobar"));
  assert.throws(() => base32Decode("MZ1W"));
});

test("HOTP matches the RFC 4226 test values", async () => {
  const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
  for (let counter = 0; counter < expected.length; counter++) {
    assert.equal(await hotp(RFC_SECRET, counter), expected[counter], `counter ${counter}`);
  }
});

test("TOTP matches the RFC 6238 SHA-1 test values", async () => {
  const vectors: [number, string][] = [
    [59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"],
    [1234567890, "89005924"], [2000000000, "69279037"], [20000000000, "65353130"],
  ];
  for (const [time, code] of vectors) assert.equal(await totp(RFC_SECRET, time, 8), code, `T=${time}`);
});

test("an app code works within one step of drift, and only once", async () => {
  const now = 1_796_600_000;
  const current = await totp(RFC_SECRET, now);
  const previous = await totp(RFC_SECRET, now - 30);
  const next = await totp(RFC_SECRET, now + 30);
  const stale = await totp(RFC_SECRET, now - 90);
  assert.equal(await verifyTotp(RFC_SECRET, current, now), totpStep(now));
  assert.equal(await verifyTotp(RFC_SECRET, previous, now), totpStep(now) - 1);
  assert.equal(await verifyTotp(RFC_SECRET, next, now), totpStep(now) + 1);
  assert.equal(await verifyTotp(RFC_SECRET, stale, now), null);
  assert.equal(await verifyTotp(RFC_SECRET, current, now, totpStep(now)), null, "replayed code refused");
  assert.equal(await verifyTotp(RFC_SECRET, "12345", now), null);
  assert.equal(await verifyTotp(RFC_SECRET, "abcdef", now), null);
});

test("emailed codes are six digits, hashed per address, and compared safely", async () => {
  for (let i = 0; i < 200; i++) assert.match(randomDigits(6), /^\d{6}$/);
  const secret = "s".repeat(40);
  const a = await emailCodeHash(secret, "a@example.com", "123456");
  assert.equal(a, await emailCodeHash(secret, "a@example.com", "123456"));
  assert.notEqual(a, await emailCodeHash(secret, "b@example.com", "123456"));
  assert.notEqual(a, await emailCodeHash("t".repeat(40), "a@example.com", "123456"));
  assert.equal(constantTimeEqual(a, a), true);
  assert.equal(constantTimeEqual(a, a.slice(0, -1) + (a.endsWith("0") ? "1" : "0")), false);
  assert.equal(isSixDigitCode("012345"), true);
  assert.equal(isSixDigitCode("12345"), false);
});

test("authenticator keys are sealed with AES-GCM and open only with the same secret", async () => {
  const sealed = await sealText("k".repeat(40), "JBSWY3DPEHPK3PXP");
  assert.notEqual(sealed, await sealText("k".repeat(40), "JBSWY3DPEHPK3PXP"), "fresh IV each time");
  assert.equal(await openText("k".repeat(40), sealed), "JBSWY3DPEHPK3PXP");
  await assert.rejects(() => openText("x".repeat(40), sealed));
  assert.match(otpauthUri("JBSWY3DPEHPK3PXP", "a@example.com", "sanctionnews.com"),
    /^otpauth:\/\/totp\/sanctionnews\.com%3Aa%40example\.com\?secret=JBSWY3DPEHPK3PXP&issuer=sanctionnews\.com&algorithm=SHA1&digits=6&period=30$/);
});

test("email addresses are normalised and checked", () => {
  assert.equal(normaliseEmail("  Jane.Doe@Example.COM "), "jane.doe@example.com");
  for (const bad of ["", "jane", "jane@", "@example.com", "jane@example", "a b@example.com", "<x>@example.com", 42, null]) {
    assert.equal(normaliseEmail(bad), null, String(bad));
  }
});

test("the sign-in cookie is host-only, HttpOnly, Secure and Lax; 90 days only when remembered", () => {
  const remembered = sessionCookie("tok", true);
  assert.match(remembered, new RegExp(`^${SESSION_COOKIE}=tok; `));
  for (const part of ["Path=/", "HttpOnly", "Secure", "SameSite=Lax", `Max-Age=${REMEMBER_SECONDS}`]) assert.ok(remembered.includes(part), part);
  assert.equal(REMEMBER_SECONDS, 90 * 86400);
  assert.doesNotMatch(sessionCookie("tok", false), /Max-Age|Expires/, "browser-session cookie when not remembered");
  assert.doesNotMatch(remembered, /Domain=/, "__Host- cookies carry no Domain");
  assert.match(clearedSessionCookie(), /Max-Age=0/);
  assert.equal(readCookie(`a=1; ${SESSION_COOKIE}=xyz; b=2`, SESSION_COOKIE), "xyz");
  assert.equal(readCookie("a=1", SESSION_COOKIE), null);
});

test("cross-site requests are refused; same-site and non-browser requests pass", () => {
  const req = (origin?: string) => new Request("https://sanctionnews.com/api/account/signin", {
    method: "POST", headers: { host: "sanctionnews.com", ...(origin ? { origin } : {}) },
  });
  assert.equal(isSameOrigin(req("https://sanctionnews.com")), true);
  assert.equal(isSameOrigin(req("https://evil.example")), false);
  assert.equal(isSameOrigin(req("null")), false);
  assert.equal(isSameOrigin(req()), true);
  assert.equal(isFresh(1000, 1000 + FRESH_SECONDS), true);
  assert.equal(isFresh(1000, 1001 + FRESH_SECONDS), false);
});

test("account routes refuse cross-site writes and never cache replies", () => {
  for (const route of ["code", "signin", "me", "verify", "signout", "authenticator", "alerts"]) {
    const src = read(`app/api/account/${route}/route.ts`);
    if (/export async function (POST|PATCH|PUT|DELETE)/.test(src)) assert.match(src, /crossSite\(request\)/, `${route} checks the origin`);
    assert.match(src, /from "@\/src\/lib\/member-http"/, `${route} replies through member-http (no-store)`);
  }
  assert.match(read("src/lib/member-http.ts"), /"Cache-Control": "no-store"/);
});

test("codes are never logged or stored in plain form", () => {
  const route = read("app/api/account/code/route.ts");
  assert.doesNotMatch(route, /console\.\w+\([^)]*\bcode\b(?!\s*email)/i);
  const members = read("src/lib/members.ts");
  assert.match(members, /emailCodeHash\(secret, email, code\)/);
  assert.doesNotMatch(read("migrations/0003_members.sql"), /\bcode TEXT\b/);
  assert.match(read("src/lib/member-http.ts"), /ACCOUNT_DEV_CODES !== "1" \|\| process\.env\.RESEND_API_KEY/, "dev codes only without email and only on localhost");
});
