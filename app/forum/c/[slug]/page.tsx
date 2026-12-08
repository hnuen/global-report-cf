"use client";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import TopicRows from "../../_lib/TopicRows";
import { useForum } from "../../_lib/ForumShell";
import { useApi, type CategoryView, type TopicSummary } from "../../_lib/api";
import { Loading, Msg, Pager } from "../../_lib/ui";

interface Listing { category: CategoryView; topics: TopicSummary[]; page: number; pages: number; total: number; canStart: boolean; startBlocker: string | null }

const ACCESS: Record<string, string> = {
  members: "Only signed-in members can read this category.",
  granted: "Invite only: open to the members the admins have let in.",
  staff: "Only moderators and admins can see this category.",
};

function Category() {
  const { slug } = useParams<{ slug: string }>();
  const page = Number(useSearchParams()?.get("page") ?? 1) || 1;
  const { me } = useForum();
  const { data, error } = useApi<Listing>(`/api/forum/topics?category=${encodeURIComponent(slug)}&page=${page}`);
  useEffect(() => { if (data) document.title = `${data.category.name} · Forum · The Global Report`; }, [data]);
  if (error) return <><p className="fm-crumbs"><Link href="/forum">Forum</Link></p><Msg m={{ bad: true, text: error }} /></>;
  if (!data) return <Loading />;
  const c = data.category;
  return (
    <>
      <p className="fm-crumbs"><Link href="/forum">Forum</Link> › {c.group}</p>
      <div className="fm-head">
        <div>
          <h1>{c.name}</h1>
          {c.description && <p className="fm-lede">{c.description}</p>}
          {ACCESS[c.readAccess] && <p className="fm-small fm-muted" style={{ margin: "-8px 0 12px" }}>{ACCESS[c.readAccess]}</p>}
        </div>
        <div className="fm-actions">
          {data.canStart && <Link className="fm-btn" href={`/forum/new?c=${c.slug}`}>New topic</Link>}
        </div>
      </div>
      {!data.canStart && data.startBlocker && me?.member && <p className="fm-small fm-muted" style={{ marginTop: 0 }}>{data.startBlocker}</p>}
      {data.topics.length === 0 ? <p className="fm-empty">No topics here yet.{data.canStart ? " Start the first one." : ""}</p> : <TopicRows topics={data.topics} />}
      <Pager page={data.page} pages={data.pages} href={p => `/forum/c/${c.slug}?page=${p}`} />
    </>
  );
}

export default function CategoryPage() {
  return <Suspense fallback={<Loading />}><Category /></Suspense>;
}
