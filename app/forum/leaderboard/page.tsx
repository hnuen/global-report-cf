"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { POINTS, TRUST_NAMES, TRUST_UNLOCKS } from "@/src/lib/forum-rules";
import { useApi, type Author } from "../_lib/api";
import { AuthorName, Loading, Msg } from "../_lib/ui";

interface Board { period: "week" | "month" | "all"; category: { slug: string; name: string } | null; rows: { position: number; author: Author; points: number }[]; you: { position: number | null; points: number } | null }

const PERIODS = [["week", "This week"], ["month", "This month"], ["all", "All time"]] as const;

function Leaderboard() {
  const params = useSearchParams();
  const router = useRouter();
  const period = (params?.get("period") ?? "month") as Board["period"];
  const category = params?.get("category") ?? "";
  const { data, error } = useApi<Board>(`/api/forum/leaderboard?period=${period}${category ? `&category=${encodeURIComponent(category)}` : ""}`);
  const { data: home } = useApi<{ groups: { name: string; categories: { slug: string; name: string }[] }[] }>("/api/forum");
  useEffect(() => { document.title = "Leaderboard · Forum · The Global Report"; }, []);
  const href = (p: string, c: string) => `/forum/leaderboard?period=${p}${c ? `&category=${encodeURIComponent(c)}` : ""}`;

  return (
    <>
      <h1>Leaderboard</h1>
      <p className="fm-lede">Points come mostly from other members: +{POINTS.reaction} for each Helpful or Insightful reaction (up to {POINTS.reactionDailyCap} a day), +{POINTS.answer} when your reply is accepted as the answer, +{POINTS.replied} when someone else replies to you (up to {POINTS.repliedDailyCap} a day). A post a moderator removes costs {Math.abs(POINTS.removed)}. Staff aren&apos;t ranked, and you can leave the board in your <Link href="/forum/settings">settings</Link>.</p>
      <div className="fm-actions" style={{ justifyContent: "space-between" }}>
        <div className="fm-tabs" role="tablist" aria-label="Period" style={{ margin: 0, borderBottom: 0 }}>
          {PERIODS.map(([key, label]) => <Link key={key} href={href(key, category)} role="tab" aria-selected={period === key}>{label}</Link>)}
        </div>
        <label className="fm-small" style={{ display: "flex", gap: 8, alignItems: "center" }}>Category
          <select value={category} onChange={e => router.push(href(period, e.target.value))} style={{ width: "auto", minWidth: 200 }}>
            <option value="">All categories</option>
            {home?.groups.map(g => <optgroup key={g.name} label={g.name}>{g.categories.map(c => <option key={c.slug} value={c.slug}>{c.name}</option>)}</optgroup>)}
          </select>
        </label>
      </div>
      {error && <Msg m={{ bad: true, text: error }} />}
      {!data && !error && <Loading />}
      {data && (data.rows.length === 0 ? <p className="fm-empty">No points earned {period === "all" ? "yet" : period === "week" ? "this week yet" : "this month yet"}{data.category ? ` in ${data.category.name}` : ""}.</p> : (
        <table className="fm-board" style={{ marginTop: 12 }}>
          <thead><tr><th style={{ width: 50 }}>#</th><th>Member</th><th style={{ textAlign: "right" }}>Points</th></tr></thead>
          <tbody>
            {data.rows.map(r => (
              <tr key={r.author.handle ?? r.position}>
                <td>{r.position}</td>
                <td><AuthorName author={r.author} avatar={28} /></td>
                <td className="num">{r.points.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
      {data?.you && <p className="fm-small" style={{ marginTop: 12 }}>You: {data.you.points.toLocaleString()} points{data.you.position ? `, #${data.you.position}` : ""} for this period.</p>}

      <h2>Trust levels</h2>
      <table className="fm-board">
        <thead><tr><th>Level</th><th>What it unlocks</th></tr></thead>
        <tbody>{TRUST_NAMES.map((n, i) => <tr key={n}><td><span className={`fm-rank r${i}`}>{n}</span></td><td className="fm-small">{TRUST_UNLOCKS[i]}</td></tr>)}</tbody>
      </table>
      <p className="fm-small fm-muted">Member: 3 days and 3 posts with nothing removed. Regular: 30 days and 50 points with no warning in the last month. Leader: 90 days and 300 points, confirmed by an admin. The admins may tune these numbers.</p>
    </>
  );
}

export default function LeaderboardPage() {
  return <Suspense fallback={<Loading />}><Leaderboard /></Suspense>;
}
