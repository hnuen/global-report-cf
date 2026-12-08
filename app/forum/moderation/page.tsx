"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect } from "react";
import ModQueue, { LogTable, type LogEntry } from "../_lib/ModQueue";
import { useForum } from "../_lib/ForumShell";
import { api, useApi } from "../_lib/api";
import { Loading, Msg } from "../_lib/ui";

/** Staff signed in as members call the API with their own cookie. */
async function call(url: string, method = "GET", body?: unknown) {
  const res = await api(url, method, body);
  if (!res.ok) throw new Error(res.data.error ?? `Request failed (HTTP ${res.status})`);
  return res.data;
}

function Moderation() {
  const { me, reload } = useForum();
  const memberId = useSearchParams()?.get("member");
  const { data: log, error } = useApi<{ log: LogEntry[] }>(memberId && me?.member?.staff ? `/api/forum/mod?log=1&member=${encodeURIComponent(memberId)}` : null);
  useEffect(() => { document.title = "Moderation · Forum · The Global Report"; }, []);
  const callAndRefresh = useCallback(async (url: string, method?: string, body?: unknown) => {
    const data = await call(url, method, body);
    if (method && method !== "GET") void reload();
    return data;
  }, [reload]);

  if (!me) return <Loading />;
  if (!me.member?.staff) return <p className="fm-empty">This page is for moderators.</p>;
  if (memberId) {
    return (
      <>
        <p className="fm-crumbs"><Link href="/forum/moderation">Moderation</Link></p>
        <h1>Staff log for one member</h1>
        {error && <Msg m={{ bad: true, text: error }} />}
        {!log && !error ? <Loading /> : log && <LogTable entries={log.log} />}
      </>
    );
  }
  return (
    <>
      <h1>Moderation</h1>
      <p className="fm-lede">Look at every report within 24 hours. Each action is logged with your name; members are told the reason and can appeal once to a different moderator.</p>
      <ModQueue call={callAndRefresh} admin={me.member.role === "admin"} />
    </>
  );
}

export default function ModerationPage() {
  return <Suspense fallback={<Loading />}><Moderation /></Suspense>;
}
