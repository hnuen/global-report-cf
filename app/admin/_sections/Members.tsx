"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { SectionProps } from "../page";
import { adminFetch, Badge, Card, Empty, Metrics, Notice, PageHeader, Spinner, TabPanel, Tabs } from "../_ui";

interface Member {
  id: string; email: string; displayName: string | null; status: "active" | "disabled";
  hasAuthenticator: boolean; createdAt: number; lastLoginAt: number | null; devices: number;
}

type Filter = "active" | "disabled" | "all";
const FILTERS: { key: Filter; label: string; match: (m: Member) => boolean }[] = [
  { key: "active", label: "Active", match: m => m.status === "active" },
  { key: "disabled", label: "Switched off", match: m => m.status === "disabled" },
  { key: "all", label: "All", match: () => true },
];

const day = (seconds: number | null) => seconds ? new Date(seconds * 1000).toLocaleDateString() : "—";

export default function MembersSection({ secret, onError, tab, setTab }: SectionProps) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await adminFetch<{ members: Member[] }>(secret, "/api/admin/members");
      setMembers(d.members);
    } catch (e) { setMessage({ tone: "bad", text: onError(e) }); setMembers([]); }
  }, [secret, onError]);
  useEffect(() => { void load(); }, [load]);

  async function act(m: Member, action: "signout" | "disable" | "enable", done: string) {
    setBusyId(m.id); setMessage(null);
    try {
      await adminFetch(secret, "/api/admin/members", { method: "POST", body: JSON.stringify({ id: m.id, action }) });
      setMessage({ tone: "good", text: done });
      await load();
    } catch (e) { setMessage({ tone: "bad", text: onError(e) }); }
    finally { setBusyId(null); }
  }

  const filter = (FILTERS.some(f => f.key === tab) ? tab : "active") as Filter;
  const counts = useMemo(() => Object.fromEntries(FILTERS.map(f => [f.key, (members ?? []).filter(f.match).length])) as Record<Filter, number>, [members]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = FILTERS.find(f => f.key === filter)!.match;
    return (members ?? []).filter(m => match(m) && (!q || `${m.email} ${m.displayName ?? ""}`.toLowerCase().includes(q)));
  }, [members, filter, query]);
  const withApp = (members ?? []).filter(m => m.hasAuthenticator).length;

  return (
    <>
      <PageHeader eyebrow="Site" title="Members"
        description={<>People with an account at <a href="/account" target="_blank" rel="noreferrer">/account</a>. They sign in with an emailed code or an authenticator app; there are no passwords.</>}
        actions={<button className="adm-btn adm-btn--secondary" onClick={load}>Reload</button>} />
      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      <Metrics items={[
        { label: "Active members", value: members ? counts.active : "—" },
        { label: "Using an authenticator app", value: members ? withApp : "—" },
        { label: "Switched off", value: members ? counts.disabled : "—" },
      ]} />

      <Tabs label="Member status" active={filter} onChange={setTab}
        tabs={FILTERS.map(f => ({ key: f.key, label: f.label, count: members ? counts[f.key] : null }))} />
      <TabPanel tab={filter}>
        <Card flush title={FILTERS.find(f => f.key === filter)!.label} actions={
          <input type="search" placeholder="Search email or name" value={query} onChange={e => setQuery(e.target.value)} style={{ minWidth: 220 }} />}>
          {!members ? <Empty><Spinner /></Empty> : visible.length === 0 ? <Empty>{query ? "No members match your search." : "No members here yet."}</Empty> : (
            <div className="adm-table-wrap">
              <table>
                <thead><tr><th>Member</th><th>Sign-in</th><th>Devices</th><th>Joined</th><th>Last sign-in</th><th /></tr></thead>
                <tbody>
                  {visible.map(m => (
                    <tr key={m.id}>
                      <td>
                        <strong style={{ fontWeight: 600 }}>{m.displayName || m.email}</strong>
                        {m.displayName && <div className="adm-muted" style={{ fontSize: 12.5 }}>{m.email}</div>}
                      </td>
                      <td>
                        {m.status === "disabled" ? <Badge tone="bad">Switched off</Badge>
                          : m.hasAuthenticator ? <Badge tone="good">Email or app</Badge> : <Badge>Email code</Badge>}
                      </td>
                      <td className="adm-muted">{m.devices}</td>
                      <td className="nowrap adm-muted">{day(m.createdAt)}</td>
                      <td className="nowrap adm-muted">{day(m.lastLoginAt)}</td>
                      <td className="nowrap" style={{ textAlign: "right" }}>
                        <div className="adm-actions" style={{ justifyContent: "flex-end" }}>
                          <button className="adm-btn adm-btn--secondary adm-btn--small" disabled={busyId === m.id || m.devices === 0}
                            onClick={() => act(m, "signout", `${m.email} signed out on every device.`)}>Sign out everywhere</button>
                          {m.status === "active" ? (
                            <button className="adm-btn adm-btn--danger adm-btn--small" disabled={busyId === m.id}
                              onClick={() => window.confirm(`Switch off ${m.email}? They are signed out and can't sign in until you switch them back on.`) && act(m, "disable", "Account switched off.")}>Switch off</button>
                          ) : (
                            <button className="adm-btn adm-btn--secondary adm-btn--small" disabled={busyId === m.id}
                              onClick={() => act(m, "enable", "Account switched back on.")}>Switch on</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </TabPanel>
    </>
  );
}
