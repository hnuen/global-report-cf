"use client";
/**
 * The frame around every forum page: the site masthead, the forum bar with
 * unread counts, notices about the visitor's standing, and the gate that
 * shows "not open yet" or "sign in to read" when it applies. Pages read the
 * visitor's forum status with useForum().
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { css, LABELS, SECTIONS } from "../../AppContent";
import { FORUM_CSS } from "./styles";
import { api, fullDate, type ForumMe } from "./api";
import { Loading } from "./ui";

interface ForumContext { me: ForumMe | null; reload: () => Promise<void> }
const Ctx = createContext<ForumContext>({ me: null, reload: async () => {} });
export const useForum = () => useContext(Ctx);

/** Pages a suspended member, or a visitor to a members-only forum, may still open. */
const ALWAYS_OPEN = ["/forum/rules", "/forum/notifications", "/forum/join"];

export default function ForumShell({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<ForumMe | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const pathname = usePathname() ?? "/forum";

  const reload = useCallback(async () => {
    const res = await api<ForumMe>("/api/forum/me");
    if (res.ok) { setMe(res.data); setFailed(null); }
    else setFailed(res.data.error ?? "The forum could not be loaded.");
  }, []);

  useEffect(() => { void reload(); }, [reload, pathname]);
  useEffect(() => {
    if (!me?.member) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") void reload(); }, 60000);
    return () => clearInterval(timer);
  }, [me?.member, reload]);

  const member = me?.member ?? null;
  const counts = me?.counts;
  const here = (href: string): "page" | undefined => (href === "/forum" ? pathname === "/forum" || pathname.startsWith("/forum/c/") || pathname.startsWith("/forum/t/") : pathname.startsWith(href)) ? "page" : undefined;
  const signInHref = `/account?next=${encodeURIComponent(pathname)}`;
  const open = ALWAYS_OPEN.some(p => pathname.startsWith(p));

  let gate: ReactNode = null;
  if (!me && !failed) gate = <Loading />;
  else if (failed) gate = <div className="fm-card" style={{ marginTop: 28 }}><p className="fm-msg bad">{failed}</p><button className="fm-btn quiet" onClick={() => reload()}>Try again</button></div>;
  else if (me && !me.visible) gate = (
    <div className="fm-card" style={{ marginTop: 28, maxWidth: 620 }}>
      <h1 style={{ marginTop: 0 }}>The forum isn't open yet</h1>
      <p className="fm-muted">A discussion space for sanctions and compliance professionals is on its way. In the meantime, the latest news is on the <a href="/">front page</a>{me.signedIn ? "" : <> and you can <a href="/account">create an account</a> for alerts</>}.</p>
    </div>
  );
  else if (me && member && (member.standing === "suspended" || member.standing === "banned") && !open) gate = (
    <div className="fm-card" style={{ marginTop: 28, maxWidth: 620 }}>
      <h1 style={{ marginTop: 0 }}>{member.standing === "banned" ? "Your forum access has been removed" : "Your forum access is suspended"}</h1>
      <p className="fm-muted">{member.standing === "suspended" ? `You can use the forum again from ${fullDate(member.suspendedUntil)}. ` : ""}The reason is in your <Link href="/forum/notifications">notifications</Link>, where you can also appeal within 30 days.</p>
    </div>
  );
  else if (me && !me.canRead && !open) gate = (
    <div className="fm-card" style={{ marginTop: 28, maxWidth: 620 }}>
      <h1 style={{ marginTop: 0 }}>Members only</h1>
      <p className="fm-muted">The forum is open to signed-in members. Signing in takes a code sent to your email; there are no passwords.</p>
      <a className="fm-btn" href={signInHref}>Sign in or create an account</a>
    </div>
  );

  const banners: ReactNode[] = [];
  if (me?.visible && me.mode === "staff") banners.push(<div key="staff" className="fm-banner info"><strong>Staff preview.</strong> Only moderators and admins can see the forum. Everyone else sees &ldquo;not open yet&rdquo; until it is opened under Admin → Forum.</div>);
  if (member?.standing === "pending") banners.push(<div key="pending" className="fm-banner">Your forum membership is waiting for a moderator to approve it. You can read in the meantime.</div>);
  if (member?.standing === "muted") banners.push(<div key="muted" className="fm-banner">You can read, but you can't post, react or send messages until {fullDate(member.mutedUntil)}. See your <Link href="/forum/notifications">notifications</Link> for the reason.</div>);
  if (me?.visible && me.canRead && me.needsHandle && !pathname.startsWith("/forum/join")) {
    banners.push(<div key="join" className="fm-banner info">Pick a forum name to post, react and send messages. <Link href={`/forum/join?next=${encodeURIComponent(pathname)}`}><strong>Join the forum</strong></Link></div>);
  }

  return (
    <main className="fm" style={{ minHeight: "100vh", background: "#fff" }}>
      <style>{css}</style>
      <style>{FORUM_CSS}</style>
      <div className="masthead">
        <div className="mast-inner">
          <a href="/" style={{ textDecoration: "none" }}><span className="pub-name">The Global Report</span></a>
        </div>
      </div>
      <div className="sec-nav">
        <div className="sec-nav-inner">
          {SECTIONS.map(s => (
            <a key={s} href={s === "all" ? "/" : `/?section=${s}`} className={`sec-tab ${s}`} style={{ textDecoration: "none", display: "block" }}>{LABELS[s]}</a>
          ))}
          <a href="/contact" className="sec-tab contact">Contact Us</a>
          <a href="/account" className="sec-tab contact">Account</a>
        </div>
      </div>
      <div className="fm-bar">
        <div className="fm-bar-inner">
          <Link href="/forum" className="fm-brand">Forum<small>BETA</small></Link>
          {me?.visible && me.canRead && (
            <nav className="fm-nav" aria-label="Forum">
              <Link href="/forum" aria-current={here("/forum")}>Topics</Link>
              <Link href="/forum/leaderboard" aria-current={here("/forum/leaderboard")}>Leaderboard</Link>
              <Link href="/forum/search" aria-current={here("/forum/search")}>Search</Link>
              {member && me.messages && (
                <Link href="/forum/messages" aria-current={here("/forum/messages")}>
                  Messages{counts && counts.unread + counts.requests > 0 && <span className="fm-count" aria-label={`${counts.unread + counts.requests} new`}>{counts.unread + counts.requests}</span>}
                </Link>
              )}
              {member && (
                <Link href="/forum/notifications" aria-current={here("/forum/notifications")}>
                  Notifications{counts && counts.notifications > 0 && <span className="fm-count" aria-label={`${counts.notifications} unread`}>{counts.notifications}</span>}
                </Link>
              )}
              {member?.staff && (
                <Link href="/forum/moderation" aria-current={here("/forum/moderation")}>
                  Moderation{counts && counts.staff > 0 && <span className="fm-count quiet">{counts.staff}</span>}
                </Link>
              )}
              <span className="fm-nav-right">
                {member ? (
                  <>
                    <Link href={`/forum/u/${encodeURIComponent(member.handle)}`} aria-current={here(`/forum/u/${member.handle}`)}>@{member.handle}</Link>
                    <Link href="/forum/settings" aria-current={here("/forum/settings")} title="Your forum settings">Settings</Link>
                  </>
                ) : me.signedIn ? (
                  me.needsHandle && <Link href="/forum/join" className="fm-btn small">Join</Link>
                ) : (
                  <a href={signInHref} className="fm-btn small">Sign in</a>
                )}
              </span>
            </nav>
          )}
        </div>
      </div>
      {banners.length > 0 && <div className="fm-banner-wrap">{banners}</div>}
      <Ctx.Provider value={{ me, reload }}>
        <div className="fm-wrap">{gate ?? children}</div>
      </Ctx.Provider>
    </main>
  );
}
