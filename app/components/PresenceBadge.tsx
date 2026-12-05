"use client";
/**
 * PresenceBadge — formerly a live "N reading now" indicator (now hidden), and the single place
 * the client heartbeat runs from. It keeps an anonymous random visitor id in
 * localStorage (no cookie, no PII), POSTs /api/presence every 30s while the tab
 * is visible. The count itself is shown only in the admin (Visitors).
 */
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

const BEAT_MS = 30_000;
const VID_KEY = "gr_vid";

function getVid(): string {
  try {
    let v = localStorage.getItem(VID_KEY);
    if (!v || v.length < 8) {
      v = (crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36))
        .replace(/[^a-zA-Z0-9_-]/g, "");
      localStorage.setItem(VID_KEY, v);
    }
    return v;
  } catch {
    // Private mode / storage blocked — fall back to an ephemeral per-load id.
    return Math.random().toString(36).slice(2, 18);
  }
}

export default function PresenceBadge() {
  const [online, setOnline] = useState<number | null>(null);
  const vidRef = useRef<string>("");
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // The owner using the admin console is not a reader: no heartbeat, no badge.
  const isAdmin = (usePathname() ?? "").startsWith("/admin");

  useEffect(() => {
    if (isAdmin) return;
    vidRef.current = getVid();
    let cancelled = false;

    async function beat() {
      if (document.visibilityState === "hidden") return;
      try {
        const res = await fetch("/api/presence", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ vid: vidRef.current }),
          cache: "no-store",
          keepalive: true,
        });
        if (!res.ok) return;
        const data = await res.json() as { online?: number };
        if (!cancelled && typeof data.online === "number") setOnline(data.online);
      } catch { /* offline / transient — keep last value */ }
    }

    beat();
    timerRef.current = setInterval(beat, BEAT_MS);
    const onVis = () => { if (document.visibilityState === "visible") beat(); };
    document.addEventListener("visibilitychange", onVis);

    return () => {
      cancelled = true;
      if (timerRef.current) clearInterval(timerRef.current);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [isAdmin]);

  // The live count is not shown on the public site (owner request, Dec 2026);
  // the heartbeat above still runs so /admin → Visitors can report it.
  void online;
  return null;
}
