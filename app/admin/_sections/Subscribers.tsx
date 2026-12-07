"use client";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import type { SectionProps } from "../page";
import { adminFetch, Badge, Card, Empty, Metrics, Notice, PageHeader, Spinner, TabPanel, Tabs } from "../_ui";
import { ALERT_CATEGORIES, describeSections, sectionsToCategoryKeys } from "@/src/lib/alert-categories";
import { ALL_PROGRAM_KEYS, describePrograms, validatePrograms } from "@/src/lib/alert-programs";
import { compactSourceSelection, describeSourceSelection, sourceUnitsFor } from "@/src/lib/alert-sources";
import { ProgramPicker, SourcePicker } from "../_pickers";

type Status = "pending_telegram_link" | "pending_approval" | "approved" | "denied" | "revoked";
interface Subscriber {
  id: string; channel: "telegram" | "whatsapp" | "sms" | "ntfy"; name?: string; phone?: string; email?: string;
  telegramChatId?: string; ntfyTopic?: string; sections?: string[]; sourceGroups?: string[]; programs?: string[]; minAlertScore?: number;
  status: Status; createdAt: number; approvedAt?: number;
}

const STATUS: Record<Status, { label: string; tone: "good" | "warn" | "bad" | "neutral" }> = {
  pending_telegram_link: { label: "Awaiting Telegram /start", tone: "warn" },
  pending_approval: { label: "Awaiting approval", tone: "warn" },
  approved: { label: "Approved", tone: "good" },
  denied: { label: "Denied", tone: "neutral" },
  revoked: { label: "Revoked", tone: "bad" },
};
type Filter = "all" | "pending" | "approved" | "inactive";
const FILTERS: { key: Filter; label: string; match: (s: Status) => boolean }[] = [
  { key: "pending", label: "Pending", match: s => s === "pending_approval" || s === "pending_telegram_link" },
  { key: "approved", label: "Approved", match: s => s === "approved" },
  { key: "inactive", label: "Denied / revoked", match: s => s === "denied" || s === "revoked" },
  { key: "all", label: "All", match: () => true },
];

const editProblem = (e: { cats: string[]; sources: string[]; programs: string[] }) =>
  e.cats.length === 0 ? "Pick at least one category."
    : e.sources.length === 0 ? "Pick at least one source."
    : e.cats.includes("sanctions") && e.programs.length === 0 ? "Pick at least one sanctions program." : null;

const contactOf = (s: Subscriber) =>
  s.channel === "ntfy" ? [s.ntfyTopic && `topic: ${s.ntfyTopic}`, s.email].filter(Boolean).join(" · ") || "—"
    : s.phone || s.telegramChatId || s.email || "—";

export default function SubscribersSection({ secret, onError, onChanged, tab, setTab }: SectionProps & { onChanged?: (pending: number) => void }) {
  const [subs, setSubs] = useState<Subscriber[] | null>(null);
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; cats: string[]; sources: string[]; programs: string[]; score: number } | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await adminFetch<{ subscribers: Subscriber[] }>(secret, "/api/admin/subscribers");
      const list = [...d.subscribers].sort((a, b) => b.createdAt - a.createdAt);
      setSubs(list);
      onChanged?.(list.filter(s => s.status === "pending_approval").length);
    } catch (e) { setMessage({ tone: "bad", text: onError(e) }); }
  }, [secret, onError, onChanged]);
  useEffect(() => { load(); }, [load]);

  async function act(id: string, method: "POST" | "DELETE" | "PATCH", body: object, done: string) {
    setBusyId(id); setMessage(null);
    try {
      await adminFetch(secret, "/api/admin/subscribers", { method, body: JSON.stringify({ id, ...body }) });
      setMessage({ tone: "good", text: done });
      setEditing(null);
      await load();
    } catch (e) { setMessage({ tone: "bad", text: onError(e) }); }
    finally { setBusyId(null); }
  }

  const counts = useMemo(() => Object.fromEntries(FILTERS.map(f => [f.key, (subs ?? []).filter(s => f.match(s.status)).length])) as Record<Filter, number>, [subs]);
  const filter: Filter = (FILTERS.some(f => f.key === tab) ? tab : counts.pending ? "pending" : "approved") as Filter;
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = FILTERS.find(f => f.key === filter)!.match;
    return (subs ?? []).filter(s => match(s.status) && (!q || [s.name, contactOf(s), s.channel].join(" ").toLowerCase().includes(q)));
  }, [subs, filter, query]);

  return (
    <>
      <PageHeader eyebrow="Alerts" title="Subscribers"
        description={<>People who signed up at <a href="/subscribe" target="_blank" rel="noreferrer">/subscribe</a>. Approve requests from the email link; review, adjust or revoke access here. Your own Telegram/ntfy (set in Cloudflare) isn't listed; choose what it receives under Alert settings → Programs & sources.</>}
        actions={<button className="adm-btn adm-btn--secondary" onClick={load}>Reload</button>} />
      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      <Metrics items={[
        { label: "Approved", value: counts.approved ?? "—" },
        { label: "Pending", value: counts.pending ?? "—", tone: counts.pending ? "warn" : undefined },
        { label: "Denied / revoked", value: counts.inactive ?? "—" },
        { label: "Total records", value: counts.all ?? "—" },
      ]} />

      <Tabs label="Subscriber status" active={filter} onChange={key => { setTab(key); setEditing(null); }}
        tabs={FILTERS.map(f => ({ key: f.key, label: f.label, count: subs ? counts[f.key] : null, tone: f.key === "pending" ? "warn" as const : undefined }))} />
      <TabPanel tab={filter}>
      <Card flush title={FILTERS.find(f => f.key === filter)!.label} actions={
        <input type="search" placeholder="Search name or contact" value={query} onChange={e => setQuery(e.target.value)} style={{ minWidth: 220 }} />}>
        {!subs ? <Empty><Spinner /></Empty> : visible.length === 0 ? <Empty>{query ? "No subscribers match your search." : filter === "pending" ? "Nobody is waiting for approval." : subs.length ? "None in this list." : "No subscribers yet."}</Empty> : (
          <div className="adm-table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Channel</th><th>Contact</th><th>Status</th><th>Alerts</th><th>Requested</th><th /></tr></thead>
              <tbody>
                {visible.map(s => {
                  const open = editing?.id === s.id;
                  return (
                    <Fragment key={s.id}>
                      <tr>
                        <td><strong style={{ fontWeight: 600 }}>{s.name || "—"}</strong></td>
                        <td style={{ textTransform: s.channel === "sms" ? "none" : "capitalize" }}>{s.channel === "sms" ? "SMS" : s.channel}</td>
                        <td className="adm-muted" style={{ overflowWrap: "anywhere" }}>{contactOf(s)}</td>
                        <td><Badge tone={STATUS[s.status].tone}>{STATUS[s.status].label}</Badge></td>
                        <td className="adm-muted" style={{ maxWidth: 220 }}>
                          {describeSections(s.sections)}
                          <div style={{ fontSize: 12.5 }}>{describeSourceSelection(s.sourceGroups)} · min {s.minAlertScore ?? 65}</div>
                          {s.programs?.length ? <div style={{ fontSize: 12.5 }}>{describePrograms(s.programs)}</div> : null}
                        </td>
                        <td className="nowrap adm-muted">{new Date(s.createdAt).toLocaleDateString()}</td>
                        <td className="nowrap" style={{ textAlign: "right" }}>
                          <div className="adm-actions" style={{ justifyContent: "flex-end" }}>
                            <button className="adm-btn adm-btn--secondary adm-btn--small"
                              onClick={() => setEditing(open ? null : {
                                id: s.id, cats: sectionsToCategoryKeys(s.sections), sources: sourceUnitsFor(s.sourceGroups),
                                programs: s.programs?.length ? validatePrograms(s.programs) : ALL_PROGRAM_KEYS, score: s.minAlertScore ?? 65,
                              })}>
                              {open ? "Close" : "Edit"}
                            </button>
                            {s.status === "approved" ? (
                              <button className="adm-btn adm-btn--danger adm-btn--small" disabled={busyId === s.id}
                                onClick={() => window.confirm(`Revoke alert access for ${s.name || "this subscriber"}?`) && act(s.id, "POST", {}, "Access revoked.")}>Revoke</button>
                            ) : (
                              <button className="adm-btn adm-btn--danger adm-btn--small" disabled={busyId === s.id}
                                onClick={() => window.confirm("Permanently remove this record? This can't be undone.") && act(s.id, "DELETE", {}, "Record removed.")}>Remove</button>
                            )}
                          </div>
                        </td>
                      </tr>
                      {open && editing && (
                        <tr>
                          <td colSpan={7} style={{ background: "#f8faff", padding: "16px 18px" }}>
                            <div className="adm-form" style={{ maxWidth: "none" }}>
                              <div className="adm-field">Categories
                                <div className="adm-chips">
                                  {ALERT_CATEGORIES.map(c => {
                                    const on = editing.cats.includes(c.key);
                                    return <button key={c.key} type="button" className="adm-chip" aria-pressed={on}
                                      onClick={() => setEditing({ ...editing, cats: on ? editing.cats.filter(k => k !== c.key) : [...editing.cats, c.key] })}>{c.label}</button>;
                                  })}
                                </div>
                              </div>
                              {editing.cats.includes("sanctions") && (
                                <div className="adm-field">Sanctions programs <small className="adm-muted">Filters Sanctions &amp; Penalties alerts only</small>
                                  <ProgramPicker value={editing.programs} onChange={programs => setEditing({ ...editing, programs })} />
                                </div>
                              )}
                              <div className="adm-field">Sources <small className="adm-muted">Government sources are on by default; public news is opt-in</small>
                                <SourcePicker value={editing.sources} onChange={sources => setEditing({ ...editing, sources })} />
                              </div>
                              <div className="adm-actions">
                                <label className="adm-field" style={{ gridTemplateColumns: "auto 90px", alignItems: "center" }}>Minimum score
                                  <input type="number" min={0} max={100} value={editing.score} onChange={e => setEditing({ ...editing, score: Number(e.target.value) })} />
                                </label>
                                <button className="adm-btn" disabled={busyId === s.id || !!editProblem(editing)}
                                  onClick={() => act(s.id, "PATCH", {
                                    categories: editing.cats,
                                    sourceGroups: compactSourceSelection(editing.sources),
                                    programs: editing.programs.length === ALL_PROGRAM_KEYS.length ? [] : editing.programs,
                                    minAlertScore: editing.score,
                                  }, "Subscriber updated.")}>
                                  {busyId === s.id ? <><Spinner /> Saving…</> : "Save"}
                                </button>
                                {editProblem(editing) && <span className="adm-muted">{editProblem(editing)}</span>}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      </TabPanel>
    </>
  );
}
