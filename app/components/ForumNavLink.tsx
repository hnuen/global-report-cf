"use client";
/**
 * "Forum" link for the site navigation. Shows only when the forum is open to
 * this visitor (the admin can switch it off), with a count of unread
 * notifications and messages for members. A closed forum is remembered for a
 * few minutes in this tab so the news pages don't ask on every view.
 */
import { useEffect, useState } from "react";

const CACHE_KEY = "sn-forum-closed-until";

export default function ForumNavLink({ className }: { className: string }) {
  const [state, setState] = useState<{ visible: boolean; count: number } | null>(null);
  useEffect(() => {
    try {
      if (Number(sessionStorage.getItem(CACHE_KEY) ?? 0) > Date.now()) return;
    } catch { /* private mode */ }
    let cancelled = false;
    fetch("/api/forum/me", { credentials: "same-origin", cache: "no-store" })
      .then(res => res.ok ? res.json() : null)
      .then(d => {
        if (cancelled || !d) return;
        const visible = !!d.visible;
        const c = d.counts;
        setState({ visible, count: c ? (c.notifications ?? 0) + (c.unread ?? 0) + (c.requests ?? 0) : 0 });
        try { if (!visible) sessionStorage.setItem(CACHE_KEY, String(Date.now() + 5 * 60 * 1000)); } catch { /* private mode */ }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  if (!state?.visible) return null;
  return <a href="/forum" className={className}>Forum{state.count > 0 ? ` (${state.count})` : ""}</a>;
}
