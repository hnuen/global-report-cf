"use client";
import Link from "next/link";
import { useForum } from "./_lib/ForumShell";
import { plural, useApi, type CategoryView, type TopicSummary } from "./_lib/api";
import { Loading, Msg, Time } from "./_lib/ui";

interface Home { groups: { name: string; categories: CategoryView[] }[]; latest: TopicSummary[] }

const ACCESS: Record<string, string> = { members: "Members only", granted: "Invite only", staff: "Staff only" };

export default function ForumHome() {
  const { me } = useForum();
  const { data, error } = useApi<Home>("/api/forum");
  const member = me?.member;
  return (
    <>
      <div className="fm-head">
        <div>
          <h1>Forum</h1>
          <p className="fm-lede">Discuss sanctions programs, enforcement and day-to-day compliance with other practitioners. Please read the <Link href="/forum/rules">community guidelines</Link> before posting.</p>
        </div>
        {member && member.standing === "active" && <div className="fm-actions"><Link className="fm-btn" href="/forum/new">New topic</Link></div>}
      </div>
      {error && <Msg m={{ bad: true, text: error }} />}
      {!data && !error && <Loading />}
      {data && (
        <div className="fm-layout">
          <div>
            {data.groups.length === 0 && <p className="fm-empty">No categories yet.</p>}
            {data.groups.map(group => (
              <section key={group.name} className="fm-group" aria-label={group.name}>
                <h2>{group.name}</h2>
                {group.categories.map(c => (
                  <div key={c.slug} className="fm-cat">
                    <div>
                      <Link className="fm-cat-name" href={`/forum/c/${c.slug}`}>{c.name}</Link>
                      {ACCESS[c.readAccess] && <span className="fm-lock">{ACCESS[c.readAccess]}</span>}
                      {c.postAccess === "staff" && <span className="fm-lock">Team posts only</span>}
                      {c.description && <p>{c.description}</p>}
                    </div>
                    <div className="fm-cat-stat">{plural(c.topics, "topic")}<br />{plural(c.posts, "post")}</div>
                    <div className="fm-cat-last">
                      {c.lastTopic ? <><Link href={`/forum/t/${c.lastTopic.id}`}>{c.lastTopic.title}</Link><span className="fm-muted"><Time s={c.lastPostAt} /></span></> : <span className="fm-muted">No topics yet</span>}
                    </div>
                  </div>
                ))}
              </section>
            ))}
          </div>
          <aside className="fm-side">
            <div className="fm-card">
              <h3>Latest activity</h3>
              {data.latest.length === 0 ? <p className="fm-muted fm-small" style={{ margin: 0 }}>Nothing posted yet. Be the first.</p> : (
                <ul className="fm-list">
                  {data.latest.map(t => (
                    <li key={t.id}>
                      <Link href={`/forum/t/${t.id}`} className="fm-topic-title" style={{ fontSize: 14.5 }}>{t.title}</Link>
                      <div className="fm-topic-meta">{t.category.name} · {plural(t.replies, "reply", "replies")} · <Time s={t.lastPostAt} /></div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {member && (
              <div className="fm-card">
                <h3>Your standing</h3>
                <p className="fm-small" style={{ margin: "0 0 6px" }}><strong>{member.rank}</strong> · {plural(member.points, "point")} · {plural(member.posts, "post")}</p>
                <p className="fm-small fm-muted" style={{ margin: 0 }}>{member.unlocks}.</p>
                <p className="fm-small" style={{ margin: "8px 0 0" }}><Link href="/forum/leaderboard">See the leaderboard</Link></p>
              </div>
            )}
            {me && !member && (
              <div className="fm-card">
                <h3>Take part</h3>
                <p className="fm-small fm-muted" style={{ margin: "0 0 10px" }}>{me.signedIn ? "Pick a forum name to post, react and send messages." : "Sign in with a code sent to your email, then pick a forum name."}</p>
                {me.signedIn
                  ? <Link className="fm-btn small" href="/forum/join">Join the forum</Link>
                  : <a className="fm-btn small" href="/account?next=%2Fforum%2Fjoin">Sign in</a>}
              </div>
            )}
          </aside>
        </div>
      )}
    </>
  );
}
