"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { LIMITS } from "@/src/lib/forum-rules";
import { useForum } from "../_lib/ForumShell";
import { api, useApi } from "../_lib/api";
import { Composer, Loading, Msg, type Message } from "../_lib/ui";

const DRAFT_KEY = "sn-forum-draft";

function NewTopic() {
  const router = useRouter();
  const preset = useSearchParams()?.get("c") ?? "";
  const { me } = useForum();
  const { data, error } = useApi<{ categories: { slug: string; name: string; group: string }[] }>(me?.member ? "/api/forum/topics?postable=1" : null);
  const [category, setCategory] = useState(preset);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  // Keep an unsent draft in this browser tab, in case the page is closed by mistake.
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? "null");
      if (saved) { setTitle(saved.title ?? ""); setBody(saved.body ?? ""); if (!preset && saved.category) setCategory(saved.category); }
    } catch { /* private mode */ }
  }, [preset]);
  useEffect(() => {
    try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ title, body, category })); } catch { /* private mode */ }
  }, [title, body, category]);

  if (!me) return <Loading />;
  if (!me.member) {
    return (
      <div className="fm-card" style={{ marginTop: 28, maxWidth: 620 }}>
        <h1 style={{ marginTop: 0 }}>Start a topic</h1>
        <p className="fm-muted">{me.signedIn ? "Pick a forum name first." : "Sign in, then pick a forum name."}</p>
        {me.signedIn ? <Link className="fm-btn" href="/forum/join?next=%2Fforum%2Fnew">Join the forum</Link> : <a className="fm-btn" href="/account?next=%2Fforum%2Fnew">Sign in</a>}
      </div>
    );
  }
  const categories = data?.categories ?? [];
  const groups = [...new Set(categories.map(c => c.group))];

  return (
    <>
      <p className="fm-crumbs"><Link href="/forum">Forum</Link></p>
      <h1>Start a topic</h1>
      {error && <Msg m={{ bad: true, text: error }} />}
      {data && categories.length === 0 && (
        <div className="fm-card">
          <p style={{ margin: 0 }}>You can't start topics yet. {me.member.standing !== "active"
            ? "Your account can't post right now."
            : `Starting topics opens at a higher trust level (you're ${me.member.rank}). Until then, reply to topics that interest you; ${me.member.unlocks.toLowerCase()}.`}</p>
        </div>
      )}
      {categories.length > 0 && (
        <form className="fm-card" style={{ maxWidth: 820 }} onSubmit={async e => {
          e.preventDefault();
          setBusy(true); setMessage(null);
          const res = await api<{ id: number }>("/api/forum/topics", "POST", { category, title, body });
          setBusy(false);
          if (!res.ok) { setMessage({ bad: true, text: res.data.error ?? "The topic could not be posted." }); return; }
          try { sessionStorage.removeItem(DRAFT_KEY); } catch { /* private mode */ }
          router.push(`/forum/t/${res.data.id}`);
        }}>
          <label className="fm-field" style={{ marginTop: 0 }}>Category
            <select value={category} onChange={e => setCategory(e.target.value)} required>
              <option value="" disabled>Choose a category</option>
              {groups.map(g => (
                <optgroup key={g} label={g}>
                  {categories.filter(c => c.group === g).map(c => <option key={c.slug} value={c.slug}>{c.name}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          <label className="fm-field">Title
            <input type="text" value={title} onChange={e => setTitle(e.target.value)} maxLength={LIMITS.titleMax} placeholder="A clear question or headline" required />
            <small>{LIMITS.titleMin} to {LIMITS.titleMax} characters.</small>
          </label>
          <div className="fm-field">
            <span>Post</span>
            <Composer value={body} onChange={setBody} label="Post" placeholder="Give the details. If you say someone is (or isn't) on a sanctions list, link the official source." />
          </div>
          <Msg m={message} />
          <div className="fm-actions" style={{ marginTop: 16 }}>
            <button className="fm-btn" disabled={busy || !category || title.trim().length < LIMITS.titleMin || body.trim().length < LIMITS.topicBodyMin}>{busy ? "Posting…" : "Post topic"}</button>
            <Link className="fm-btn quiet" href={category ? `/forum/c/${category}` : "/forum"}>Cancel</Link>
          </div>
        </form>
      )}
      {!data && !error && <Loading />}
    </>
  );
}

export default function NewTopicPage() {
  return <Suspense fallback={<Loading />}><NewTopic /></Suspense>;
}
