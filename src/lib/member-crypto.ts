/**
 * Crypto for passwordless member sign-in: email codes, authenticator-app
 * codes (RFC 6238 TOTP), session tokens and sealed secrets.
 *
 * Web Crypto only, so the same code runs in Cloudflare Workers and in the
 * Node test runner. Never imported by browser code.
 */

const encoder = new TextEncoder();
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const bytes = (value: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(value);

// ── Encodings ────────────────────────────────────────────────────────────────

/** RFC 4648 base32 without padding (authenticator apps accept it unpadded). */
export function base32Encode(data: Uint8Array): string {
  let value = 0;
  let bits = 0;
  let out = "";
  for (const byte of data) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Uint8Array {
  const clean = text.toUpperCase().replace(/[\s=-]/g, "");
  const out: number[] = [];
  let value = 0;
  let bits = 0;
  for (const char of clean) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new Error("Invalid base32 text");
    value = ((value << 5) | index) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export function base64url(data: Uint8Array): string {
  let binary = "";
  for (const byte of data) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64url(text: string): Uint8Array {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

const hex = (data: ArrayBuffer) => Array.from(new Uint8Array(data), b => b.toString(16).padStart(2, "0")).join("");

// ── Random values ────────────────────────────────────────────────────────────

export function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  crypto.getRandomValues(out);
  return out;
}

/** Unguessable session token for the sign-in cookie. */
export const randomToken = (length = 32) => base64url(randomBytes(length));

/** Uniform decimal code (rejection sampling avoids modulo bias). Leading zeros are kept. */
export function randomDigits(length = 6): string {
  const max = 10 ** length;
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const buffer = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buffer);
    if (buffer[0] < limit) return String(buffer[0] % max).padStart(length, "0");
  }
}

// ── Hashing ──────────────────────────────────────────────────────────────────

export async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

/** Compare without stopping at the first difference. */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Stored form of an emailed code: bound to the address so a hash can't be reused for another one. */
export const emailCodeHash = (secret: string, email: string, code: string) => hmacHex(secret, `email-code:${email}:${code}`);

// ── Authenticator codes (RFC 4226 HOTP / RFC 6238 TOTP, SHA-1, 30 s) ─────────

export const TOTP_PERIOD = 30;
export const totpStep = (unixSeconds: number) => Math.floor(unixSeconds / TOTP_PERIOD);

export async function hotp(secret: Uint8Array, counter: number, digits = 6): Promise<string> {
  const key = await crypto.subtle.importKey("raw", bytes(secret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const message = new Uint8Array(8);
  let rest = counter;
  for (let i = 7; i >= 0; i--) {
    message[i] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, message));
  const offset = mac[mac.length - 1] & 0x0f;
  const binary = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(binary % 10 ** digits).padStart(digits, "0");
}

export const totp = (secret: Uint8Array, unixSeconds: number, digits = 6) => hotp(secret, totpStep(unixSeconds), digits);

/**
 * Checks a 6-digit app code against the previous, current and next 30-second
 * step (phone clocks drift). Returns the matching step, or null. A step at or
 * before `lastStep` is refused, so each code works once.
 */
export async function verifyTotp(secret: Uint8Array, code: string, unixSeconds: number, lastStep: number | null = null): Promise<number | null> {
  if (!/^\d{6}$/.test(code)) return null;
  const now = totpStep(unixSeconds);
  let matched: number | null = null;
  for (const step of [now - 1, now, now + 1]) {
    if (lastStep !== null && step <= lastStep) continue;
    if (constantTimeEqual(await hotp(secret, step), code) && matched === null) matched = step;
  }
  return matched;
}

export function otpauthUri(secretBase32: string, account: string, issuer = "Sanction News"): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${TOTP_PERIOD}`;
}

// ── Sealed secrets (authenticator keys at rest) ──────────────────────────────

async function sealingKey(secret: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest("SHA-256", encoder.encode(`authenticator-key:${secret}`));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** AES-GCM with a fresh 12-byte IV; returns "iv.ciphertext" in base64url. */
export async function sealText(secret: string, plain: string): Promise<string> {
  const iv = bytes(randomBytes(12));
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await sealingKey(secret), encoder.encode(plain));
  return `${base64url(iv)}.${base64url(new Uint8Array(sealed))}`;
}

export async function openText(secret: string, sealed: string): Promise<string> {
  const [ivText, dataText] = sealed.split(".");
  if (!ivText || !dataText) throw new Error("Malformed sealed value");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes(fromBase64url(ivText)) },
    await sealingKey(secret),
    bytes(fromBase64url(dataText)),
  );
  return new TextDecoder().decode(plain);
}

// ── Input checks ─────────────────────────────────────────────────────────────

/** Lower-cased address, or null when it doesn't look like one. */
export function normaliseEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length < 6 || email.length > 254) return null;
  return /^[^\s@<>"',;:()[\]\\]+@[^\s@<>"',;:()[\]\\]+\.[a-z]{2,}$/.test(email) ? email : null;
}

export const isSixDigitCode = (value: unknown): value is string => typeof value === "string" && /^\d{6}$/.test(value);
