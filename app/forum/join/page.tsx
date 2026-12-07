"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { validateHandle } from "@/src/lib/forum-rules";
import { useForum } from "../_lib/ForumShell";
import { api } from "../_lib/api";
import { Loading, Msg, type Message } from "../_lib/ui";

/** Only go back to forum pages after joining. */
const safeNext = (next: string | null | undefined) => next && /^\/forum(\/|$|\?)/.test(next) && !next.startsWith("/forum/join") ? next : "/forum";

function Join() {
  const router = useRouter();
  const next = safeNext(useSearchParams()?.get("next"));
  const { me, reload } = useForum();
  const [handle, setHandle] = useState("");
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  useEffect(() => { document.title = "Join the forum · The Global Report"; }, []);
  useEffect(() => { if (me?.member) router.replace(next); }, [me?.member, next, router]);

  if (!me) return <Loading />;
  if (!me.visible) return null;
  if (!me.signedIn) {
    return (
      <div className="fm-card" style={{ marginTop: 28, maxWidth: 620 }}>
        <h1 style={{ marginTop: 0 }}>Join the forum</h1>
        <p className="fm-muted">First sign in. There are no passwords: you get a 6-digit code by email (or from an authenticator app).</p>
        <a className="fm-btn" href={`/account?next=${encodeURIComponent(`/forum/join?next=${next}`)}`}>Sign in or create an account</a>
      </div>
    );
  }
  const checked = handle ? validateHandle(handle) : null;
  return (
    <div style={{ maxWidth: 620 }}>
      <h1>Join the forum</h1>
      <p className="fm-lede">Pick the name other members will see. It doesn&apos;t have to be your real name, and you can change it once a month.</p>
      <form className="fm-card" onSubmit={async e => {
        e.preventDefault();
        setBusy(true); setMessage(null);
        const res = await api<{ handle: string; pending: boolean }>("/api/forum/me", "POST", { handle, accept });
        setBusy(false);
        if (!res.ok) { setMessage({ bad: true, text: res.data.error ?? "Could not join. Please try again." }); return; }
        await reload();
        router.replace(next);
      }}>
        <label className="fm-field" style={{ marginTop: 0 }}>Forum name
          <input type="text" value={handle} onChange={e => setHandle(e.target.value.replace(/^@/, ""))} placeholder="e.g. ana_k" autoComplete="nickname" autoFocus maxLength={24} />
          <small>{checked && !checked.ok ? <span style={{ color: "#b91c1c" }}>{checked.error}</span> : "3 to 24 letters, numbers, dots, dashes or underscores."}</small>
        </label>
        <label className="fm-check">
          <input type="checkbox" checked={accept} onChange={e => setAccept(e.target.checked)} />
          <span>I&apos;m 18 or older and I agree to the <Link href="/forum/rules" target="_blank">community guidelines</Link>.</span>
        </label>
        {me.joinPolicy === "approval" && <p className="fm-small fm-muted" style={{ margin: "12px 0 0" }}>During the beta a moderator approves new members before they can post. You can read straight away.</p>}
        <Msg m={message} />
        <div className="fm-actions" style={{ marginTop: 16 }}>
          <button className="fm-btn" disabled={busy || !accept || !checked?.ok}>{busy ? "Joining…" : "Join the forum"}</button>
        </div>
      </form>
    </div>
  );
}

export default function JoinPage() {
  return <Suspense fallback={<Loading />}><Join /></Suspense>;
}
