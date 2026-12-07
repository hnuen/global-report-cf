"use client";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { LIMITS } from "@/src/lib/forum-rules";
import Markup from "../../_lib/Markup";
import { useForum } from "../../_lib/ForumShell";
import { api, fullDate, plural, useApi, type PostView } from "../../_lib/api";
import { AskModal, AuthorName, Avatar, Composer, Loading, Modal, Msg, Pager, ReportButton, Time, type Message } from "../../_lib/ui";

interface TopicData {
  topic: { id: number; title: string; status: string; pinned: boolean; locked: boolean; createdAt: number; lastPostAt: number; views: number; answerPostId: number | null };
  category: { slug: string; name: string; group: string };
  answer: { id: number; handle: string | null; excerpt: string } | null;
  posts: PostView[]; page: number; pages: number; total: number; following: boolean;
  can: { reply: boolean; replyBlocker: string | null; follow: boolean; editTitle: boolean; moderate: boolean; move: boolean };
}

type Ask = { title: string; intro?: string; confirm: string; danger?: boolean; reason?: boolean; days?: { max: number; initial: number; label: string }; run: (reason: string, days: number) => Promise<string | null> };

function Topic() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const pageParam = params?.get("page") ?? "1";
  const postParam = params?.get("post");
  const url = `/api/forum/topics/${id}?${postParam ? `post=${postParam}` : `page=${pageParam}`}`;
  const { data, error, reload, setData } = useApi<TopicData>(url);
  const { me, reload: reloadMe } = useForum();
  const [reply, setReply] = useState("");
  const [replyTo, setReplyTo] = useState<{ id: number; handle: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [moving, setMoving] = useState(false);
  const [revisions, setRevisions] = useState<{ title: string | null; body: string; replacedAt: number }[] | null>(null);
  const composer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!data) return;
    document.title = `${data.topic.title} · Forum · The Global Report`;
    const target = postParam ? `p${postParam}` : window.location.hash.slice(1);
    if (target) requestAnimationFrame(() => document.getElementById(target)?.scrollIntoView({ block: "start" }));
  }, [data, postParam]);

  const call = async (path: string, method: string, body?: unknown): Promise<string | null> => {
    const res = await api(path, method, body);
    return res.ok ? null : (res.data.error ?? "That didn't work. Please try again.");
  };
  const mod = (body: Record<string, unknown>) => call("/api/forum/mod", "POST", body);
  const after = async (failure: string | null, done?: string) => {
    if (failure) { setMessage({ bad: true, text: failure }); return failure; }
    if (done) setMessage({ bad: false, text: done });
    await reload();
    return null;
  };

  if (error) return <><p className="fm-crumbs"><Link href="/forum">Forum</Link></p><Msg m={{ bad: true, text: error }} /></>;
  if (!data) return <Loading />;
  const { topic, can } = data;
  const isStaff = !!me?.member?.staff;

  const focusComposer = () => requestAnimationFrame(() => {
    composer.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    composer.current?.querySelector("textarea")?.focus();
  });
  const startReply = (p: PostView) => { setReplyTo({ id: p.id, handle: p.author.handle }); focusComposer(); };
  const quote = (p: PostView) => {
    const quoted = (p.body ?? "").split("\n").map(line => `> ${line}`).join("\n");
    setReply(r => `${r ? `${r}\n\n` : ""}> @${p.author.handle ?? "member"} wrote:\n${quoted}\n\n`);
    setReplyTo({ id: p.id, handle: p.author.handle });
    focusComposer();
  };

  const react = async (p: PostView, kind: "helpful" | "insightful") => {
    const on = !p.reacted[kind];
    const res = await api<{ reactions: PostView["reactions"] }>(`/api/forum/posts/${p.id}`, "POST", { action: on ? "react" : "unreact", kind });
    if (!res.ok) { setMessage({ bad: true, text: res.data.error ?? "That didn't work." }); return; }
    setData(d => d && { ...d, posts: d.posts.map(x => x.id === p.id ? { ...x, reactions: res.data.reactions, reacted: { ...x.reacted, [kind]: on } } : x) });
  };

  const submitReply = async () => {
    setBusy(true); setMessage(null);
    const res = await api<{ id: number; page: number }>(`/api/forum/topics/${topic.id}`, "POST", { body: reply, replyTo: replyTo?.id });
    setBusy(false);
    if (!res.ok) { setMessage({ bad: true, text: res.data.error ?? "Your reply could not be posted." }); return; }
    setReply(""); setReplyTo(null);
    void reloadMe();
    router.push(`/forum/t/${topic.id}?post=${res.data.id}#p${res.data.id}`);
  };

  return (
    <>
      <p className="fm-crumbs"><Link href="/forum">Forum</Link> › <Link href={`/forum/c/${data.category.slug}`}>{data.category.name}</Link></p>
      <div className="fm-head">
        <div style={{ minWidth: 0 }}>
          <h1>
            {topic.pinned && <span className="fm-flag pin">Pinned</span>}
            {topic.locked && <span className="fm-flag locked">Locked</span>}
            {topic.answerPostId && <span className="fm-flag answered">Answered</span>}
            {topic.status !== "visible" && <span className="fm-flag removed">{topic.status === "hidden" ? "Removed" : "Deleted"}</span>}
            {topic.title}
          </h1>
          <p className="fm-muted fm-small" style={{ margin: 0 }}>{plural(Math.max(0, data.total - 1), "reply", "replies")} · {plural(topic.views, "view")} · started <Time s={topic.createdAt} /></p>
        </div>
        <div className="fm-actions">
          {can.follow && (
            <button className="fm-btn quiet small" onClick={async () => {
              const failure = await call(`/api/forum/topics/${topic.id}`, "PATCH", { action: data.following ? "unfollow" : "follow" });
              if (failure) setMessage({ bad: true, text: failure }); else setData(d => d && { ...d, following: !d.following });
            }}>{data.following ? "Following ✓" : "Follow"}</button>
          )}
          {can.move && <button className="fm-btn quiet small" onClick={() => setMoving(true)}>Move</button>}
        </div>
      </div>

      {can.moderate && (
        <div className="fm-staff" aria-label="Staff tools">
          <h3>Staff tools</h3>
          <div className="fm-actions">
            <button className="fm-btn quiet small" onClick={async () => after(await mod({ action: topic.pinned ? "unpinTopic" : "pinTopic", topicId: topic.id }), topic.pinned ? "Unpinned." : "Pinned to the top of its category.")}>{topic.pinned ? "Unpin" : "Pin"}</button>
            <button className="fm-btn quiet small" onClick={async () => after(await mod({ action: topic.locked ? "unlockTopic" : "lockTopic", topicId: topic.id }), topic.locked ? "Unlocked." : "Locked: only staff can reply.")}>{topic.locked ? "Unlock" : "Lock"}</button>
            {topic.status === "visible"
              ? <button className="fm-btn danger small" onClick={() => setAsk({ title: "Remove this topic", intro: "The author is told why and can appeal.", confirm: "Remove topic", danger: true, run: async reason => after(await mod({ action: "hideTopic", topicId: topic.id, reason }), "Topic removed.") })}>Remove topic</button>
              : topic.status === "hidden" && <button className="fm-btn quiet small" onClick={async () => after(await mod({ action: "restoreTopic", topicId: topic.id }), "Topic restored.")}>Restore topic</button>}
          </div>
        </div>
      )}

      <Msg m={message} />

      <div>
        {data.posts.map(p => (
          <PostItem key={p.id} p={p} topicId={topic.id} title={topic.title} canEditTitle={can.editTitle && p.first}
            answer={data.page === 1 && p.first ? data.answer : null}
            onReply={() => startReply(p)} onQuote={() => quote(p)} onReact={kind => react(p, kind)}
            canReplyHere={can.reply} isStaff={isStaff}
            onSaved={async () => { setMessage(null); await reload(); }}
            onAccept={async on => after(await call(`/api/forum/topics/${topic.id}`, "PATCH", { action: "answer", postId: on ? p.id : null }), on ? "Marked as the answer." : "Answer cleared.")}
            onDelete={() => setAsk({ title: "Delete this post?", intro: p.first && data.total === 1 ? "Nobody has replied, so the whole topic goes." : "This can't be undone.", confirm: "Delete", danger: true, reason: false,
              run: async () => {
                const res = await api<{ topicDeleted: boolean }>(`/api/forum/posts/${p.id}`, "DELETE");
                if (!res.ok) return res.data.error ?? "Could not delete the post.";
                if (res.data.topicDeleted) { router.push(`/forum/c/${data.category.slug}`); return null; }
                await reload(); return null;
              } })}
            onHide={() => setAsk({ title: "Remove this post", intro: "The author is told why and can appeal. Points it earned stop counting and they lose 10.", confirm: "Remove post", danger: true, run: async reason => after(await mod({ action: "hidePost", postId: p.id, reason }), "Post removed.") })}
            onRestore={async () => { await after(await mod({ action: "restorePost", postId: p.id }), "Post restored."); }}
            onHistory={async () => {
              const res = await api<{ revisions: { title: string | null; body: string; replacedAt: number }[] }>("/api/forum/mod", "POST", { action: "revisions", postId: p.id });
              if (res.ok) setRevisions(res.data.revisions); else setMessage({ bad: true, text: res.data.error ?? "Could not load the history." });
            }} />
        ))}
      </div>

      <Pager page={data.page} pages={data.pages} href={n => `/forum/t/${topic.id}?page=${n}`} />

      <section ref={composer} aria-label="Reply" style={{ marginTop: 24, borderTop: "2px solid #111", paddingTop: 16 }}>
        {can.reply ? (
          <>
            <h2 style={{ marginTop: 0 }}>Your reply</h2>
            {replyTo && (
              <div className="fm-replying">
                <span>Replying to <a href={`#p${replyTo.id}`}>@{replyTo.handle ?? "member"}</a></span>
                <button type="button" className="fm-link" onClick={() => setReplyTo(null)} aria-label="Stop replying to this post">✕</button>
              </div>
            )}
            <Composer value={reply} onChange={setReply} label="Reply" placeholder="Add to the discussion. Link official sources for claims about listings." />
            <div className="fm-actions" style={{ marginTop: 12 }}>
              <button className="fm-btn" onClick={submitReply} disabled={busy || reply.trim().length < LIMITS.replyBodyMin}>{busy ? "Posting…" : "Post reply"}</button>
            </div>
          </>
        ) : (
          <p className="fm-muted">
            {can.replyBlocker}{" "}
            {me && !me.signedIn && <a href={`/account?next=${encodeURIComponent(`/forum/t/${topic.id}`)}`}>Sign in</a>}
            {me?.needsHandle && <Link href={`/forum/join?next=${encodeURIComponent(`/forum/t/${topic.id}`)}`}>Join the forum</Link>}
          </p>
        )}
      </section>

      {ask && (
        <AskModal title={ask.title} intro={ask.intro} confirm={ask.confirm} danger={ask.danger} reason={ask.reason ?? true} days={ask.days}
          onClose={() => setAsk(null)} onConfirm={(reason, days) => ask.run(reason, days)} />
      )}
      {moving && <MoveModal topicId={topic.id} current={data.category.slug} onClose={() => setMoving(false)} onMoved={async () => { setMoving(false); await after(null, "Topic moved."); }} />}
      {revisions && (
        <Modal title="Edit history" onClose={() => setRevisions(null)}>
          {revisions.length === 0 ? <p className="fm-muted">No earlier versions kept. Edits in the first 30 minutes aren't recorded.</p> : revisions.map((r, i) => (
            <div key={i} className="fm-q-content">
              <p className="fm-small fm-muted" style={{ margin: "0 0 6px" }}>Replaced {fullDate(r.replacedAt)}{r.title ? ` · title was “${r.title}”` : ""}</p>
              <Markup text={r.body} />
            </div>
          ))}
          <button className="fm-btn quiet" onClick={() => setRevisions(null)}>Close</button>
        </Modal>
      )}
    </>
  );
}

function PostItem({ p, topicId, title, canEditTitle, answer, canReplyHere, isStaff, onReply, onQuote, onReact, onSaved, onAccept, onDelete, onHide, onRestore, onHistory }: {
  p: PostView; topicId: number; title: string; canEditTitle: boolean; answer: TopicData["answer"]; canReplyHere: boolean; isStaff: boolean;
  onReply: () => void; onQuote: () => void; onReact: (kind: "helpful" | "insightful") => void; onSaved: () => Promise<void>;
  onAccept: (on: boolean) => Promise<unknown>; onDelete: () => void; onHide: () => void; onRestore: () => Promise<void>; onHistory: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(p.body ?? "");
  const [draftTitle, setDraftTitle] = useState(title);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const showBody = p.body !== null && p.status !== "deleted";

  return (
    <article id={`p${p.id}`} className={`fm-post${p.isAnswer ? " answer" : ""}`} aria-label={`Post ${p.number} by ${p.author.handle ?? "a deleted member"}`}>
      <div><Avatar handle={p.author.handle} size={40} /></div>
      <div style={{ minWidth: 0 }}>
        <div className="fm-post-head">
          <AuthorName author={p.author} />
          <span className="fm-muted">
            <a href={`/forum/t/${topicId}?post=${p.id}#p${p.id}`} title={fullDate(p.createdAt)}><Time s={p.createdAt} /></a>
            {p.editedAt && p.status === "visible" && <span title={`Edited ${fullDate(p.editedAt)}`}> · edited</span>}
            {" "}· #{p.number}
          </span>
          {p.isAnswer && <span className="fm-flag answered">✓ Answer</span>}
          {p.replyTo && p.replyTo.handle && <span className="fm-muted">↳ replying to <a href={`/forum/t/${topicId}?post=${p.replyTo.id}#p${p.replyTo.id}`}>@{p.replyTo.handle}</a></span>}
        </div>

        {p.status === "deleted" && <p className="fm-placeholder">This post was deleted by its author.</p>}
        {p.status === "hidden" && !showBody && <p className="fm-placeholder">Removed by a moderator.</p>}
        {p.status === "flagged" && !showBody && <p className="fm-placeholder">Hidden while a moderator reviews reports.</p>}
        {p.status === "hidden" && showBody && <p className="fm-note">Removed by a moderator{p.hiddenReason ? `: ${p.hiddenReason}.` : "."} {p.mine ? "Only you and the moderators can see it." : "Only staff and the author can see it."}</p>}
        {p.status === "flagged" && showBody && <p className="fm-note warn">Hidden from others while a moderator reviews reports.</p>}

        {editing ? (
          <form style={{ marginTop: 10 }} onSubmit={async e => {
            e.preventDefault();
            setSaving(true); setError(null);
            const res = await api(`/api/forum/posts/${p.id}`, "PATCH", canEditTitle ? { body: draft, title: draftTitle } : { body: draft });
            setSaving(false);
            if (!res.ok) { setError(res.data.error ?? "Could not save."); return; }
            setEditing(false);
            await onSaved();
          }}>
            {canEditTitle && (
              <label className="fm-field" style={{ marginTop: 0 }}>Title
                <input type="text" value={draftTitle} onChange={e => setDraftTitle(e.target.value)} maxLength={LIMITS.titleMax} />
              </label>
            )}
            <div style={{ marginTop: 10 }}><Composer value={draft} onChange={setDraft} autoFocus label="Edit post" /></div>
            {error && <p className="fm-msg bad" role="alert">{error}</p>}
            <div className="fm-actions" style={{ marginTop: 10 }}>
              <button className="fm-btn small" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
              <button type="button" className="fm-btn quiet small" onClick={() => { setEditing(false); setDraft(p.body ?? ""); setDraftTitle(title); }}>Cancel</button>
            </div>
          </form>
        ) : showBody && p.body !== null ? (
          <div className="fm-post-body" style={p.status !== "visible" ? { opacity: .75 } : undefined}><Markup text={p.body} /></div>
        ) : null}

        {answer && (
          <div className="fm-answerbox">
            <strong>✓ Answer</strong> from {answer.handle ? `@${answer.handle}` : "a deleted member"}: {answer.excerpt}{" "}
            <a href={`/forum/t/${topicId}?post=${answer.id}#p${answer.id}`}>Go to the answer</a>
          </div>
        )}

        {!editing && (
          <div className="fm-post-foot">
            {(p.status === "visible") && (
              <>
                <button type="button" className="fm-react" aria-pressed={p.reacted.helpful} disabled={!p.can.react} onClick={() => onReact("helpful")}
                  title={p.can.react ? "Mark as helpful" : p.mine ? "You can't react to your own post" : "Join the forum to react"}>👍 Helpful {p.reactions.helpful > 0 && <strong>{p.reactions.helpful}</strong>}</button>
                <button type="button" className="fm-react" aria-pressed={p.reacted.insightful} disabled={!p.can.react} onClick={() => onReact("insightful")}
                  title={p.can.react ? "Mark as insightful" : p.mine ? "You can't react to your own post" : "Join the forum to react"}>💡 Insightful {p.reactions.insightful > 0 && <strong>{p.reactions.insightful}</strong>}</button>
              </>
            )}
            {canReplyHere && p.status === "visible" && <button type="button" className="fm-link" onClick={onReply}>Reply</button>}
            {canReplyHere && p.status === "visible" && p.body && <button type="button" className="fm-link" onClick={onQuote}>Quote</button>}
            {p.can.accept && <button type="button" className="fm-link" onClick={() => onAccept(!p.isAnswer)}>{p.isAnswer ? "Clear answer" : "✓ Mark as answer"}</button>}
            {p.can.edit && <button type="button" className="fm-link" onClick={() => setEditing(true)}>Edit</button>}
            {p.can.delete && <button type="button" className="fm-link" onClick={onDelete}>Delete</button>}
            {p.can.report && <ReportButton type="post" id={p.id} />}
            {p.can.moderate && !p.mine && p.status !== "deleted" && (p.status === "visible"
              ? <button type="button" className="fm-link" style={{ color: "#b91c1c" }} onClick={onHide}>Remove</button>
              : <button type="button" className="fm-link" onClick={() => void onRestore()}>Restore</button>)}
            {p.can.moderate && p.editCount > 0 && <button type="button" className="fm-link" onClick={onHistory}>History</button>}
          </div>
        )}
      </div>
    </article>
  );
}

function MoveModal({ topicId, current, onClose, onMoved }: { topicId: number; current: string; onClose: () => void; onMoved: () => Promise<void> }) {
  const { data } = useApi<{ groups: { name: string; categories: { slug: string; name: string }[] }[] }>("/api/forum");
  const [target, setTarget] = useState(current);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Move this topic" onClose={onClose}>
      {!data ? <Loading /> : (
        <form onSubmit={async e => {
          e.preventDefault();
          setBusy(true); setError(null);
          const res = await api(`/api/forum/topics/${topicId}`, "PATCH", { action: "move", category: target });
          setBusy(false);
          if (!res.ok) { setError(res.data.error ?? "Could not move the topic."); return; }
          await onMoved();
        }}>
          <label className="fm-field" style={{ marginTop: 0 }}>Category
            <select value={target} onChange={e => setTarget(e.target.value)}>
              {data.groups.map(g => <optgroup key={g.name} label={g.name}>{g.categories.map(c => <option key={c.slug} value={c.slug}>{c.name}</option>)}</optgroup>)}
            </select>
          </label>
          {error && <p className="fm-msg bad" role="alert">{error}</p>}
          <div className="fm-actions" style={{ marginTop: 16 }}>
            <button className="fm-btn" disabled={busy || target === current}>{busy ? "Moving…" : "Move"}</button>
            <button type="button" className="fm-btn quiet" onClick={onClose}>Cancel</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export default function TopicPage() {
  return <Suspense fallback={<Loading />}><Topic /></Suspense>;
}
