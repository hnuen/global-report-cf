"use client";
/** A list of topics with their flags, author, replies, views and last activity. */
import Link from "next/link";
import type { TopicSummary } from "./api";
import { AuthorName, Time } from "./ui";

export default function TopicRows({ topics }: { topics: TopicSummary[] }) {
  return (
    <ul className="fm-topics">
      {topics.map(t => (
        <li key={t.id} className={`fm-topic${t.status !== "visible" ? " hidden" : ""}`}>
          <div style={{ minWidth: 0 }}>
            {t.pinned && <span className="fm-flag pin">Pinned</span>}
            {t.answered && <span className="fm-flag answered">Answered</span>}
            {t.locked && <span className="fm-flag locked">Locked</span>}
            {t.status !== "visible" && <span className="fm-flag removed">{t.status === "hidden" ? "Removed" : "Deleted"}</span>}
            <Link href={`/forum/t/${t.id}`} className="fm-topic-title">{t.title}</Link>
            <div className="fm-topic-meta"><AuthorName author={t.author} rank={false} /> · <Time s={t.createdAt} /></div>
          </div>
          <div className="fm-topic-num"><strong>{t.replies}</strong>{t.replies === 1 ? "reply" : "replies"}</div>
          <div className="fm-topic-num fm-topic-views"><strong>{t.views}</strong>views</div>
          <div className="fm-topic-last"><Time s={t.lastPostAt} />{t.lastAuthor && <div>by {t.lastAuthor}</div>}</div>
        </li>
      ))}
    </ul>
  );
}
