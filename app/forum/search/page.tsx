"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useApi } from "../_lib/api";
import { Loading, Msg, Time } from "../_lib/ui";

interface Results { query: string; results: { topicId: number; title: string; postId: number; category: { slug: string; name: string }; lastPostAt: number; excerpt: string }[] }

function Search() {
  const params = useSearchParams();
  const router = useRouter();
  const q = params?.get("q") ?? "";
  const [input, setInput] = useState(q);
  const { data, error, loading } = useApi<Results>(q.trim().length >= 3 ? `/api/forum/search?q=${encodeURIComponent(q)}` : null);
  useEffect(() => { setInput(q); document.title = "Search · Forum · The Global Report"; }, [q]);
  return (
    <>
      <h1>Search the forum</h1>
      <form role="search" onSubmit={e => { e.preventDefault(); router.push(`/forum/search?q=${encodeURIComponent(input.trim())}`); }}
        style={{ display: "flex", gap: 8, maxWidth: 640, marginTop: 12 }}>
        <input type="search" value={input} onChange={e => setInput(e.target.value)} placeholder="Words in a title or post, e.g. general license" aria-label="Search words" />
        <button className="fm-btn" disabled={input.trim().length < 3}>Search</button>
      </form>
      {q && q.trim().length < 3 && <p className="fm-muted">Use at least three characters.</p>}
      {error && <Msg m={{ bad: true, text: error }} />}
      {loading && q.trim().length >= 3 && !data && <Loading />}
      {data && (data.results.length === 0 ? <p className="fm-empty">Nothing found for &ldquo;{data.query}&rdquo;.</p> : (
        <ul className="fm-list" style={{ marginTop: 14 }}>
          {data.results.map(r => (
            <li key={r.topicId}>
              <Link href={`/forum/t/${r.topicId}?post=${r.postId}#p${r.postId}`} className="fm-topic-title">{r.title}</Link>
              <div className="fm-topic-meta"><Link href={`/forum/c/${r.category.slug}`}>{r.category.name}</Link> · <Time s={r.lastPostAt} /></div>
              <div className="fm-small" style={{ marginTop: 4 }}>{r.excerpt}</div>
            </li>
          ))}
        </ul>
      ))}
    </>
  );
}

export default function SearchPage() {
  return <Suspense fallback={<Loading />}><Search /></Suspense>;
}
