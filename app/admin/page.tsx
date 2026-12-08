"use client";
/**
 * Admin console — /admin
 *
 * One place for everything that used to be spread over /admin/alerts,
 * /admin/analytics and /admin/subscribers, in the JapanLane admin style.
 * Sections are switched client-side via the URL hash (#overview, #alerts…),
 * so links like /admin#subscribers work and the old pages redirect here.
 *
 * Auth: the ADMIN_SECRET entered once is kept in sessionStorage (this tab
 * only; cleared on sign-out or when the tab closes) and sent as the
 * x-admin-secret header. Every admin API still checks it server-side.
 */
import { FormEvent, useCallback, useEffect, useState } from "react";
import { ADMIN_CSS, AdminApiError, adminFetch, Card, Notice, Spinner } from "./_ui";
import Overview from "./_sections/Overview";
import AlertsSection from "./_sections/Alerts";
import ScheduleSection from "./_sections/Schedule";
import SubscribersSection from "./_sections/Subscribers";
import VisitorsSection from "./_sections/Visitors";
import SourcesSection from "./_sections/Sources";
import SystemSection from "./_sections/System";
import MembersSection from "./_sections/Members";
import ForumSection from "./_sections/Forum";

export type SectionKey = "overview" | "visitors" | "sources" | "alerts" | "schedule" | "subscribers" | "members" | "forum" | "system";

export interface SectionProps {
  secret: string;
  /** Call with an error from adminFetch; signs out on 401. */
  onError: (e: unknown) => string;
  go: (section: SectionKey, tab?: string) => void;
  /** Current subsection tab from the URL (#section/tab); "" = the section's default. */
  tab: string;
  setTab: (tab: string) => void;
}

const SESSION_KEY = "sn_admin_secret";

const ICON: Record<SectionKey, string> = {
  overview: "M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 9h8V3h-8z",
  visitors: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  sources: "M4 6h16M4 12h16M4 18h10",
  alerts: "M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0",
  schedule: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20M12 6v6l4 2",
  subscribers: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M19 8v6M22 11h-6",
  members: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8",
  forum: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM8 9h8M8 13h5",
  system: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1",
};

const NAV: { group: string; items: { key: SectionKey; label: string }[] }[] = [
  { group: "Monitor", items: [
    { key: "overview", label: "Overview" },
    { key: "visitors", label: "Visitors" },
    { key: "sources", label: "Sources" },
  ] },
  { group: "Alerts", items: [
    { key: "alerts", label: "Alert settings" },
    { key: "schedule", label: "Check schedule" },
    { key: "subscribers", label: "Subscribers" },
  ] },
  { group: "Site", items: [
    { key: "members", label: "Members" },
    { key: "forum", label: "Forum" },
    { key: "system", label: "System" },
  ] },
];
const ALL_KEYS = NAV.flatMap(g => g.items.map(i => i.key));

/** Parse "#section/tab" from the URL. */
function locationFromHash(): { section: SectionKey; tab: string } {
  const h = (typeof window !== "undefined" ? window.location.hash : "").replace(/^#/, "");
  const [sec, tab = ""] = h.split("/");
  return (ALL_KEYS as string[]).includes(sec) ? { section: sec as SectionKey, tab } : { section: "overview", tab: "" };
}

function readStoredSecret(): string {
  try { return sessionStorage.getItem(SESSION_KEY) ?? ""; } catch { return ""; }
}
function storeSecret(value: string) {
  try { value ? sessionStorage.setItem(SESSION_KEY, value) : sessionStorage.removeItem(SESSION_KEY); } catch { /* private mode */ }
}

export default function AdminConsole() {
  const [ready, setReady] = useState(false);
  const [secret, setSecret] = useState("");
  const [input, setInput] = useState("");
  const [checking, setChecking] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [section, setSection] = useState<SectionKey>("overview");
  const [tab, setTabState] = useState("");
  const [pendingSubs, setPendingSubs] = useState(0);
  const [forumWork, setForumWork] = useState(0);

  const signOut = useCallback((message?: string) => {
    storeSecret("");
    setSecret("");
    setInput("");
    setSignInError(message ?? null);
  }, []);

  const verify = useCallback(async (candidate: string) => {
    setChecking(true);
    setSignInError(null);
    try {
      await adminFetch(candidate, "/api/admin/alert-settings");
      storeSecret(candidate);
      setSecret(candidate);
    } catch (e) {
      storeSecret("");
      setSecret("");
      setSignInError(e instanceof AdminApiError ? e.message : "Could not reach the server. Try again.");
    } finally {
      setChecking(false);
    }
  }, []);

  // Restore the session (this tab only) and the section from the URL.
  useEffect(() => {
    const sync = () => { const loc = locationFromHash(); setSection(loc.section); setTabState(loc.tab); };
    sync();
    const onHash = sync;
    window.addEventListener("hashchange", onHash);
    const stored = readStoredSecret();
    if (stored) verify(stored).finally(() => setReady(true));
    else setReady(true);
    document.title = "Admin · Sanction News";
    return () => window.removeEventListener("hashchange", onHash);
  }, [verify]);

  // Pending-approval count for the sidebar badge.
  useEffect(() => {
    if (!secret) return;
    adminFetch<{ subscribers: { status: string }[] }>(secret, "/api/admin/subscribers")
      .then(d => setPendingSubs(d.subscribers.filter(s => s.status === "pending_approval").length))
      .catch(() => {});
    // Reports, appeals and approvals waiting in the forum (quietly skipped before migration 0004).
    adminFetch<{ counts: Record<string, number> }>(secret, "/api/admin/forum")
      .then(d => setForumWork((d.counts.reports ?? 0) + (d.counts.appeals ?? 0) + (d.counts.pending ?? 0)))
      .catch(() => setForumWork(0));
  }, [secret, section]);

  const go = useCallback((key: SectionKey, nextTab = "") => {
    const hash = nextTab ? `#${key}/${nextTab}` : `#${key}`;
    if (window.location.hash !== hash) window.history.pushState(null, "", hash);
    setSection(key);
    setTabState(nextTab);
    document.querySelector(".adm")?.scrollTo({ top: 0 });
  }, []);

  // Switching tabs inside a section replaces the history entry's hash
  // (so Back returns to the previous section, not through every tab).
  const setTab = useCallback((nextTab: string) => {
    window.history.replaceState(null, "", `#${section}/${nextTab}`);
    setTabState(nextTab);
  }, [section]);

  const onError = useCallback((e: unknown): string => {
    if (e instanceof AdminApiError && e.status === 401) {
      signOut("Your admin password is no longer valid. Sign in again.");
      return "Signed out.";
    }
    return e instanceof Error ? e.message : String(e);
  }, [signOut]);

  const submit = (event: FormEvent) => { event.preventDefault(); if (input) verify(input); };

  const props: SectionProps = { secret, onError, go, tab, setTab };

  return (
    <div className="adm">
      <style dangerouslySetInnerHTML={{ __html: ADMIN_CSS }} />
      {!ready ? (
        <div className="adm-signin"><Spinner /></div>
      ) : !secret ? (
        <div className="adm-signin">
          <Card>
            <div className="adm-brand">Sanction News <small>ADMIN</small></div>
            <p className="adm-muted" style={{ marginTop: 10 }}>Sign in with the admin password (the <code>ADMIN_SECRET</code> set in Cloudflare).</p>
            <form onSubmit={submit}>
              <label className="adm-field">Admin password
                <input type="password" autoComplete="current-password" autoFocus value={input} onChange={e => setInput(e.target.value)} />
              </label>
              {signInError && <Notice tone="bad">{signInError}</Notice>}
              <button className="adm-btn" disabled={checking || !input}>{checking ? <><Spinner /> Checking…</> : "Sign in"}</button>
            </form>
          </Card>
        </div>
      ) : (
        <>
          <header className="adm-top">
            <a className="adm-brand" href="#overview" onClick={e => { e.preventDefault(); go("overview"); }}>Sanction News <small>ADMIN</small></a>
            <span className="adm-top-note">sanctionnews.com</span>
            <div className="adm-top-right">
              <a className="adm-top-note" href="/" target="_blank" rel="noreferrer">View site ↗</a>
              <button className="adm-btn adm-btn--secondary adm-btn--small" onClick={() => signOut()}>Sign out</button>
            </div>
          </header>
          <div className="adm-shell">
            <aside className="adm-side" aria-label="Admin sections">
              {NAV.map(group => (
                <div key={group.group}>
                  <div className="adm-side-group">{group.group}</div>
                  <nav className="adm-nav">
                    {group.items.map(item => (
                      <button key={item.key} aria-current={section === item.key ? "page" : undefined} onClick={() => go(item.key)}>
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={ICON[item.key]} /></svg>
                        {item.label}
                        {item.key === "subscribers" && pendingSubs > 0 && <span className="adm-count" title="Awaiting approval">{pendingSubs}</span>}
                        {item.key === "forum" && forumWork > 0 && <span className="adm-count" title="Reports, appeals and approvals waiting">{forumWork}</span>}
                      </button>
                    ))}
                  </nav>
                </div>
              ))}
            </aside>
            <main className="adm-main">
              {/* key: remount on section change so each section starts on its default tab */}
              {section === "overview" && <Overview key="overview" {...props} />}
              {section === "visitors" && <VisitorsSection {...props} />}
              {section === "sources" && <SourcesSection {...props} />}
              {section === "alerts" && <AlertsSection {...props} />}
              {section === "schedule" && <ScheduleSection {...props} />}
              {section === "subscribers" && <SubscribersSection {...props} onChanged={setPendingSubs} />}
              {section === "members" && <MembersSection {...props} />}
              {section === "forum" && <ForumSection {...props} />}
              {section === "system" && <SystemSection {...props} />}
            </main>
          </div>
        </>
      )}
    </div>
  );
}
