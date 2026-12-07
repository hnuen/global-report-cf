"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { LIMITS, validateHandle } from "@/src/lib/forum-rules";
import { useForum } from "../_lib/ForumShell";
import { api, day, useApi } from "../_lib/api";
import { Loading, Msg, type Message } from "../_lib/ui";

export default function SettingsPage() {
  const { me, reload } = useForum();
  const member = me?.member;
  const { data: blocks, reload: reloadBlocks } = useApi<{ blocked: { handle: string; since: number }[] }>(member ? "/api/forum/blocks" : null);
  const [handle, setHandle] = useState("");
  const [bio, setBio] = useState("");
  const [dmPolicy, setDmPolicy] = useState<"anyone" | "none">("anyone");
  const [hide, setHide] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  useEffect(() => { document.title = "Forum settings · The Global Report"; }, []);
  useEffect(() => {
    if (!member) return;
    setHandle(member.handle); setBio(member.bio ?? ""); setDmPolicy(member.dmPolicy); setHide(member.hideFromBoard);
  }, [member]);

  if (!me) return <Loading />;
  if (!member) return <p className="fm-empty">{me.signedIn ? <><Link href="/forum/join">Join the forum</Link> first.</> : <><a href="/account?next=%2Fforum%2Fsettings">Sign in</a> first.</>}</p>;

  const nextChange = member.handleChangedAt ? member.handleChangedAt + 30 * 86400 : 0;
  const canRename = nextChange <= Date.now() / 1000;
  const checked = handle !== member.handle ? validateHandle(handle) : null;

  return (
    <div style={{ maxWidth: 680 }}>
      <h1>Forum settings</h1>
      <p className="fm-lede">Your email, sign-in and alerts are on your <a href="/account">account page</a>.</p>
      <form className="fm-card" onSubmit={async e => {
        e.preventDefault();
        setBusy(true); setMessage(null);
        const res = await api("/api/forum/me", "PATCH", { ...(handle !== member.handle ? { handle } : {}), bio, dmPolicy, hideFromBoard: hide });
        setBusy(false);
        if (!res.ok) { setMessage({ bad: true, text: res.data.error ?? "Could not save." }); return; }
        setMessage({ bad: false, text: "Saved." });
        await reload();
      }}>
        <label className="fm-field" style={{ marginTop: 0 }}>Forum name
          <input type="text" value={handle} onChange={e => setHandle(e.target.value.replace(/^@/, ""))} maxLength={24} disabled={!canRename} />
          <small>{!canRename ? `You can change it again on ${day(nextChange)}.` : checked && !checked.ok ? <span style={{ color: "#b91c1c" }}>{checked.error}</span> : "You can change it once every 30 days. Links to your old name stop working."}</small>
        </label>
        <label className="fm-field">About you
          <textarea value={bio} onChange={e => setBio(e.target.value)} maxLength={LIMITS.bioMax} style={{ minHeight: 80 }} placeholder="Your role or the programs you work on (optional). Don't include contact details." />
          <small>{bio.length} / {LIMITS.bioMax}</small>
        </label>
        <fieldset style={{ border: 0, padding: 0, margin: "14px 0 0" }}>
          <legend style={{ fontWeight: 500, fontSize: 14 }}>Who can start a private conversation with you</legend>
          <label className="fm-radio"><input type="radio" checked={dmPolicy === "anyone"} onChange={() => setDmPolicy("anyone")} /> Any member (their first message waits in your Requests)</label>
          <label className="fm-radio"><input type="radio" checked={dmPolicy === "none"} onChange={() => setDmPolicy("none")} /> Nobody new (conversations you already have continue, and moderators can still reach you)</label>
        </fieldset>
        <label className="fm-check">
          <input type="checkbox" checked={hide} onChange={e => setHide(e.target.checked)} />
          <span>Leave me off the leaderboards</span>
        </label>
        <Msg m={message} />
        <div className="fm-actions" style={{ marginTop: 16 }}>
          <button className="fm-btn" disabled={busy || (checked !== null && !checked.ok)}>{busy ? "Saving…" : "Save"}</button>
          <Link className="fm-btn quiet" href={`/forum/u/${encodeURIComponent(member.handle)}`}>View your profile</Link>
        </div>
      </form>

      <h2>Blocked members</h2>
      {!blocks ? <Loading /> : blocks.blocked.length === 0 ? <p className="fm-muted">You haven&apos;t blocked anyone. Block a member from their profile; they can&apos;t message you and you aren&apos;t told about their replies.</p> : (
        <ul className="fm-list">
          {blocks.blocked.map(b => (
            <li key={b.handle} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <span><Link href={`/forum/u/${encodeURIComponent(b.handle)}`}>@{b.handle}</Link> <span className="fm-muted fm-small">since {day(b.since)}</span></span>
              <button className="fm-btn quiet small" onClick={async () => {
                const res = await api(`/api/forum/members/${encodeURIComponent(b.handle)}`, "POST", { action: "unblock" });
                if (!res.ok) setMessage({ bad: true, text: res.data.error ?? "Could not unblock." }); else await reloadBlocks();
              }}>Unblock</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
