/**
 * Browser helpers for the forum pages: JSON calls to /api/forum/*, a loading
 * hook, the shapes the API returns, and date formatting.
 */
import { useCallback, useEffect, useRef, useState } from "react";

export type Json = Record<string, any>;

export interface ApiResult<T> { ok: boolean; status: number; data: T & { error?: string; closed?: boolean } }

export async function api<T = Json>(url: string, method = "GET", body?: unknown): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: "Network error. Check your connection and try again." } as T & { error: string } };
  }
}

/** Loads a URL (null = wait) and reloads on demand. Keeps the last data while reloading. */
export function useApi<T = Json>(url: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState(0);
  const [loading, setLoading] = useState(!!url);
  const latest = useRef(url);
  latest.current = url;
  const reload = useCallback(async () => {
    if (!url) return;
    setLoading(true);
    const res = await api<T>(url);
    if (latest.current !== url) return;
    setStatus(res.status);
    if (res.ok) { setData(res.data); setError(null); }
    else { setError(res.data.error ?? `Request failed (HTTP ${res.status})`); }
    setLoading(false);
  }, [url]);
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, status, loading, reload, setData };
}

// ── Shapes returned by the API ───────────────────────────────────────────────

export interface Author {
  handle: string | null; role: "member" | "moderator" | "admin"; trust: number; rank: string;
  verified: string | null; founding: boolean; banned: boolean;
}

export interface TopicSummary {
  id: number; title: string; category: { slug: string; name: string }; author: Author; createdAt: number; lastPostAt: number;
  lastAuthor: string | null; replies: number; views: number; pinned: boolean; locked: boolean; answered: boolean; status: string;
}

export interface CategoryView {
  slug: string; name: string; description: string; group: string; program: string | null;
  readAccess: "everyone" | "members" | "granted" | "staff"; postAccess: "members" | "staff"; archived: boolean;
  topics: number; posts: number; lastPostAt: number | null; lastTopic: { id: number; title: string } | null; canPost: boolean;
}

export interface PostView {
  id: number; number: number; first: boolean; author: Author; mine: boolean; body: string | null; status: string;
  hiddenReason: string | null; createdAt: number; editedAt: number | null; editCount: number;
  replyTo: { id: number; handle: string | null } | null;
  reactions: { helpful: number; insightful: number }; reacted: { helpful: boolean; insightful: boolean }; isAnswer: boolean;
  can: { edit: boolean; delete: boolean; react: boolean; report: boolean; accept: boolean; moderate: boolean };
}

export interface ForumMe {
  visible: boolean; mode: "off" | "staff" | "open"; canRead: boolean; readAccess: "everyone" | "members"; joinPolicy: "open" | "approval";
  messages: boolean; topicTrust: number; signedIn: boolean; needsHandle: boolean;
  member: null | {
    handle: string; role: "member" | "moderator" | "admin"; staff: boolean; trust: number; rank: string; unlocks: string;
    standing: "active" | "pending" | "muted" | "suspended" | "banned"; points: number; posts: number; bio: string | null;
    dmPolicy: "anyone" | "none"; hideFromBoard: boolean; mutedUntil: number | null; suspendedUntil: number | null;
    handleChangedAt: number | null; joinedAt: number | null;
  };
  counts: null | { notifications: number; unread: number; requests: number; staff: number };
}

// ── Dates ────────────────────────────────────────────────────────────────────

export function ago(seconds: number | null | undefined): string {
  if (!seconds) return "";
  const s = Math.max(0, Math.round(Date.now() / 1000 - seconds));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} day${d === 1 ? "" : "s"} ago`;
  return new Date(seconds * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export const fullDate = (seconds: number | null | undefined) =>
  seconds ? new Date(seconds * 1000).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";

export const day = (seconds: number | null | undefined) =>
  seconds ? new Date(seconds * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—";

export const plural = (n: number, word: string, many = `${word}s`) => `${n.toLocaleString()} ${n === 1 ? word : many}`;
