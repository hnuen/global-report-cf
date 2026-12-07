"use client";
/**
 * Admin console → Forum: the on/off switch and rules, categories and who may
 * read them, the staff queue, people (roles, trust levels, badges and
 * restrictions) and the staff log.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { SectionProps } from "../page";
import { adminFetch, Badge, Card, Empty, Metrics, Notice, PageHeader, Spinner, TabPanel, Tabs } from "../_ui";
import ModQueue, { LogTable, type LogEntry } from "../../forum/_lib/ModQueue";
import { FORUM_CSS } from "../../forum/_lib/styles";
import { DEFAULT_FORUM_SETTINGS, MOD_LIMITS, TRUST_NAMES, type ForumSettings } from "@/src/lib/forum-rules";

interface Category {
  id: number; slug: string; name: string; description: string; group: string; position: number; program: string | null;
  readAccess: "everyone" | "members" | "granted" | "staff"; postAccess: "members" | "staff"; archived: boolean; topics: number; grants: number;
}
interface Overview { settings: ForumSettings; categories: Category[]; counts: Record<string, number> }
interface Person {
  memberId: string; email: string; handle: string | null; role: "member" | "moderator" | "admin"; status: string; accountStatus: string;
  standing: string; trust: number; rank: string; trustOverride: number | null; leaderConfirmed: boolean; points: number; posts: number;
  joinedAt: number | null; mutedUntil: number | null; suspendedUntil: number | null; verifiedTitle: string | null; founding: boolean; lastWarningAt: number | null;
}

const TABS = [
  { key: "switch", label: "Switch & rules" },
  { key: "categories", label: "Categories" },
  { key: "queue", label: "Reports & approvals" },
  { key: "people", label: "People" },
  { key: "log", label: "Staff log" },
];

const READ_LABEL: Record<Category["readAccess"], string> = { everyone: "Everyone", members: "Signed-in members", granted: "Invited members only", staff: "Staff only" };
const day = (s: number | null) => s ? new Date(s * 1000).toLocaleDateString() : "—";
const lines = (list: string[]) => list.join("\n");
const parseLines = (text: string) => text.split(/[\n,]/).map(s => s.trim()).filter(Boolean);

export default function ForumSection({ secret, onError, tab, setTab }: SectionProps) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [message, setMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const active = TABS.some(t => t.key === tab) ? tab : "switch";

  const load = useCallback(async () => {
    try { setOverview(await adminFetch<Overview>(secret, "/api/admin/forum")); }
    catch (e) { setMessage({ tone: "bad", text: onError(e) }); }
  }, [secret, onError]);
  useEffect(() => { void load(); }, [load]);

  const c = overview?.counts ?? {};
  const work = (c.reports ?? 0) + (c.appeals ?? 0) + (c.pending ?? 0);
  const mode = overview?.settings.mode ?? "off";

  return (
    <>
      <PageHeader eyebrow="Community" title="Forum"
        description={<>Topics, replies, private messages and ranking at <a href="/forum" target="_blank" rel="noreferrer">/forum</a>. Members sign in at /account and pick a forum name.</>}
        actions={<>
          <Badge tone={mode === "open" ? "good" : mode === "staff" ? "warn" : "neutral"}>{mode === "open" ? "Open" : mode === "staff" ? "Staff preview" : "Off"}</Badge>
          <button className="adm-btn adm-btn--secondary" onClick={load}>Reload</button>
        </>} />
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <Metrics items={[
        { label: "Forum members", value: overview ? c.members ?? 0 : "—", hint: overview ? `${c.staff ?? 0} staff` : undefined },
        { label: "Topics", value: overview ? c.topics ?? 0 : "—", hint: overview ? `${c.posts ?? 0} posts` : undefined },
        { label: "Waiting for staff", value: overview ? work : "—", tone: work > 0 ? "warn" : undefined, hint: overview ? `${c.reports ?? 0} reports · ${c.appeals ?? 0} appeals · ${c.pending ?? 0} approvals` : undefined },
      ]} />
      <Tabs label="Forum" active={active} onChange={setTab} tabs={TABS.map(t => ({ ...t, count: t.key === "queue" ? (overview ? work : null) : undefined, tone: t.key === "queue" ? "warn" as const : undefined }))} />
      <TabPanel tab={active}>
        {!overview ? <Card><Empty><Spinner /></Empty></Card> : (
          <>
            {active === "switch" && <SwitchTab secret={secret} onError={onError} settings={overview.settings} onSaved={load} />}
            {active === "categories" && <CategoriesTab secret={secret} onError={onError} categories={overview.categories} onSaved={load} />}
            {active === "queue" && <Card flush><div style={{ padding: "4px 18px 18px" }}><ModQueue embedded admin call={(url, method = "GET", body) => adminFetch(secret, url, { method, body: body === undefined ? undefined : JSON.stringify(body) })} /></div></Card>}
            {active === "people" && <PeopleTab secret={secret} onError={onError} />}
            {active === "log" && <LogTab secret={secret} onError={onError} />}
          </>
        )}
      </TabPanel>
    </>
  );
}

// ── Switch and rules ─────────────────────────────────────────────────────────

function SwitchTab({ secret, onError, settings, onSaved }: { secret: string; onError: (e: unknown) => string; settings: ForumSettings; onSaved: () => Promise<void> }) {
  const [draft, setDraft] = useState<ForumSettings>(settings);
  const [words, setWords] = useState({ blocked: lines(settings.blockedWords), flagged: lines(settings.flaggedWords), sites: lines(settings.blockedDomains) });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  useEffect(() => { setDraft(settings); setWords({ blocked: lines(settings.blockedWords), flagged: lines(settings.flaggedWords), sites: lines(settings.blockedDomains) }); }, [settings]);
  const set = (patch: Partial<ForumSettings>) => setDraft(d => ({ ...d, ...patch }));
  const setTrust = (patch: Partial<ForumSettings["trust"]>) => setDraft(d => ({ ...d, trust: { ...d.trust, ...patch } }));
  const full = { ...draft, blockedWords: parseLines(words.blocked), flaggedWords: parseLines(words.flagged), blockedDomains: parseLines(words.sites) };
  const dirty = JSON.stringify(full) !== JSON.stringify(settings);

  async function save(next = full) {
    setSaving(true); setMessage(null);
    try {
      await adminFetch(secret, "/api/admin/forum", { method: "PUT", body: JSON.stringify(next) });
      setMessage({ tone: "good", text: next.mode === "open" ? "Saved. The forum is open." : next.mode === "staff" ? "Saved. Only staff can see the forum." : "Saved. The forum is switched off." });
      await onSaved();
    } catch (e) { setMessage({ tone: "bad", text: onError(e) }); }
    finally { setSaving(false); }
  }

  const seg = <T extends string>(value: T, options: [T, string][], onChange: (v: T) => void, label: string) => (
    <div className="adm-seg" role="group" aria-label={label}>
      {options.map(([v, text]) => <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>{text}</button>)}
    </div>
  );

  return (
    <div className="adm-stack">
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <Card title="Forum switch" description="Off: nobody sees the forum. Staff preview: only moderators and admins (to set it up and test). Open: everyone.">
        <div className="adm-form">
          {seg(draft.mode, [["off", "Off"], ["staff", "Staff preview"], ["open", "Open"]], v => set({ mode: v }), "Forum mode")}
          {draft.mode !== "off" && settings.mode === "off" && <p className="adm-muted" style={{ margin: 0 }}>To use Staff preview, first give your own member account a role under People, then visit /forum and pick a forum name.</p>}
          {draft.mode === "open" && settings.mode !== "open" && <Notice tone="warn">Before opening: the guidelines are at /forum/rules, someone should check reports daily, and the privacy page should mention the forum.</Notice>}
          <p className="adm-muted" style={{ margin: 0 }}>Turning the forum off hides it but keeps every post, member and message; turning it on again brings them back.</p>
        </div>
      </Card>
      <div className="adm-grid">
        <Card title="Who can take part">
          <div className="adm-form">
            <label className="adm-field">Who can read
              {seg(draft.readAccess, [["everyone", "Everyone"], ["members", "Signed-in members"]], v => set({ readAccess: v }), "Who can read")}
            </label>
            <label className="adm-field">New forum members
              {seg(draft.joinPolicy, [["open", "Post straight away"], ["approval", "Need approval"]], v => set({ joinPolicy: v }), "New members")}
              <small className="adm-muted">With approval on, new members wait under Reports &amp; approvals. Pre-approve invited people under People.</small>
            </label>
            <label className="adm-field">Starting topics opens at
              <select value={draft.topicTrust} onChange={e => set({ topicTrust: Number(e.target.value) as ForumSettings["topicTrust"] })}>
                {TRUST_NAMES.map((n, i) => <option key={n} value={i}>{n} (trust level {i}){i === 1 ? " — recommended" : ""}</option>)}
              </select>
              <small className="adm-muted">Everyone who has joined can reply. Set it to New for an invited beta.</small>
            </label>
            <label className="adm-check"><input type="checkbox" checked={draft.messages} onChange={e => set({ messages: e.target.checked })} /> Private messages between members</label>
            <label className="adm-check"><input type="checkbox" checked={draft.foundingMembers} onChange={e => set({ foundingMembers: e.target.checked })} /> Give people who join now the Founding member badge</label>
          </div>
        </Card>
        <Card title="Trust levels" description="Members move up automatically; Leader also needs your confirmation under People.">
          <div className="adm-form">
            <div className="adm-row">
              <label className="adm-field" style={{ minWidth: 0 }}>Member after (days)<input type="number" min={0} style={{ width: "100%", minWidth: 0 }} value={draft.trust.memberDays} onChange={e => setTrust({ memberDays: Number(e.target.value) })} /></label>
              <label className="adm-field" style={{ minWidth: 0 }}>and posts<input type="number" min={0} style={{ width: "100%", minWidth: 0 }} value={draft.trust.memberPosts} onChange={e => setTrust({ memberPosts: Number(e.target.value) })} /></label>
            </div>
            <div className="adm-row">
              <label className="adm-field" style={{ minWidth: 0 }}>Regular after (days)<input type="number" min={0} style={{ width: "100%", minWidth: 0 }} value={draft.trust.regularDays} onChange={e => setTrust({ regularDays: Number(e.target.value) })} /></label>
              <label className="adm-field" style={{ minWidth: 0 }}>and points<input type="number" min={0} style={{ width: "100%", minWidth: 0 }} value={draft.trust.regularPoints} onChange={e => setTrust({ regularPoints: Number(e.target.value) })} /></label>
            </div>
            <div className="adm-row">
              <label className="adm-field" style={{ minWidth: 0 }}>Leader after (days)<input type="number" min={0} style={{ width: "100%", minWidth: 0 }} value={draft.trust.leaderDays} onChange={e => setTrust({ leaderDays: Number(e.target.value) })} /></label>
              <label className="adm-field" style={{ minWidth: 0 }}>and points<input type="number" min={0} style={{ width: "100%", minWidth: 0 }} value={draft.trust.leaderPoints} onChange={e => setTrust({ leaderPoints: Number(e.target.value) })} /></label>
            </div>
            <label className="adm-field">Report weight that hides a post until a moderator looks
              <input type="number" min={1} max={20} value={draft.autoHideWeight} onChange={e => set({ autoHideWeight: Number(e.target.value) })} />
              <small className="adm-muted">New members and Members count 1, Regulars 2, Leaders 3. A Leader&apos;s spam report hides at once.</small>
            </label>
          </div>
        </Card>
      </div>
      <Card title="Filters" description="One per line. Words match whole words in any letter case.">
        <div className="adm-row">
          <label className="adm-field">Blocked words (post refused)
            <textarea rows={6} value={words.blocked} onChange={e => setWords(w => ({ ...w, blocked: e.target.value }))} />
          </label>
          <label className="adm-field">Flagged words (posted, but sent to the queue)
            <textarea rows={6} value={words.flagged} onChange={e => setWords(w => ({ ...w, flagged: e.target.value }))} />
          </label>
          <label className="adm-field">Blocked sites (links refused)
            <textarea rows={6} placeholder="example.com" value={words.sites} onChange={e => setWords(w => ({ ...w, sites: e.target.value }))} />
          </label>
        </div>
      </Card>
      <div className="adm-actions">
        <button className="adm-btn" onClick={() => save()} disabled={saving || !dirty}>{saving ? <><Spinner /> Saving…</> : "Save changes"}</button>
        {dirty && <button className="adm-btn adm-btn--secondary" onClick={() => { setDraft(settings); setWords({ blocked: lines(settings.blockedWords), flagged: lines(settings.flaggedWords), sites: lines(settings.blockedDomains) }); }}>Undo changes</button>}
        <button className="adm-btn adm-btn--secondary" onClick={() => save({ ...DEFAULT_FORUM_SETTINGS, mode: draft.mode })} disabled={saving}>Restore recommended rules</button>
      </div>
    </div>
  );
}

// ── Categories ───────────────────────────────────────────────────────────────

const EMPTY_CATEGORY = { slug: "", name: "", description: "", group: "Community", position: 500, readAccess: "everyone", postAccess: "members", archived: false } as const;

function CategoriesTab({ secret, onError, categories, onSaved }: { secret: string; onError: (e: unknown) => string; categories: Category[]; onSaved: () => Promise<void> }) {
  const [editing, setEditing] = useState<Partial<Category> | null>(null);
  const [grantsFor, setGrantsFor] = useState<Category | null>(null);
  const [message, setMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!editing) return;
    setSaving(true); setMessage(null);
    try {
      await adminFetch(secret, "/api/admin/forum", { method: "POST", body: JSON.stringify({ action: "saveCategory", ...editing }) });
      setMessage({ tone: "good", text: `Saved “${editing.name}”.` });
      setEditing(null);
      await onSaved();
    } catch (e) { setMessage({ tone: "bad", text: onError(e) }); }
    finally { setSaving(false); }
  }

  return (
    <div className="adm-stack">
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <Card flush title="Categories" description="Listed by order number within their heading. Archived categories stay readable by link but leave the list and take no new posts."
        actions={<button className="adm-btn adm-btn--small" onClick={() => setEditing({ ...EMPTY_CATEGORY })}>Add category</button>}>
        <div className="adm-table-wrap">
          <table>
            <thead><tr><th>Order</th><th>Category</th><th>Heading</th><th>Who can read</th><th>Who can post</th><th>Topics</th><th /></tr></thead>
            <tbody>
              {categories.map(cat => (
                <tr key={cat.id} style={cat.archived ? { opacity: .55 } : undefined}>
                  <td className="adm-muted">{cat.position}</td>
                  <td><strong style={{ fontWeight: 600 }}>{cat.name}</strong>{cat.archived && <> <Badge>Archived</Badge></>}<div className="adm-muted" style={{ fontSize: 12.5 }}>/forum/c/{cat.slug}</div></td>
                  <td className="adm-muted">{cat.group}</td>
                  <td>{READ_LABEL[cat.readAccess]}{cat.readAccess === "granted" && <div className="adm-muted" style={{ fontSize: 12.5 }}>{cat.grants} let in</div>}</td>
                  <td>{cat.postAccess === "staff" ? "Staff only" : "Members"}</td>
                  <td className="adm-muted">{cat.topics}</td>
                  <td className="nowrap" style={{ textAlign: "right" }}>
                    <div className="adm-actions" style={{ justifyContent: "flex-end" }}>
                      {cat.readAccess === "granted" && <button className="adm-btn adm-btn--secondary adm-btn--small" onClick={() => setGrantsFor(cat)}>People</button>}
                      <button className="adm-btn adm-btn--secondary adm-btn--small" onClick={() => setEditing(cat)}>Edit</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {editing && (
        <Card title={editing.id ? `Edit “${editing.name}”` : "New category"}>
          <div className="adm-form" style={{ maxWidth: 760 }}>
            <div className="adm-row">
              <label className="adm-field">Name<input value={editing.name ?? ""} onChange={e => setEditing({ ...editing, name: e.target.value })} /></label>
              <label className="adm-field">Web address (/forum/c/…)<input value={editing.slug ?? ""} onChange={e => setEditing({ ...editing, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })} /></label>
            </div>
            <label className="adm-field">Description<input value={editing.description ?? ""} maxLength={200} onChange={e => setEditing({ ...editing, description: e.target.value })} /></label>
            <div className="adm-row">
              <label className="adm-field">Heading<input value={editing.group ?? ""} onChange={e => setEditing({ ...editing, group: e.target.value })} /></label>
              <label className="adm-field">Order number<input type="number" min={0} value={editing.position ?? 0} onChange={e => setEditing({ ...editing, position: Number(e.target.value) })} /></label>
            </div>
            <div className="adm-row">
              <label className="adm-field">Who can read
                <select value={editing.readAccess} onChange={e => setEditing({ ...editing, readAccess: e.target.value as Category["readAccess"] })}>
                  {Object.entries(READ_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <label className="adm-field">Who can post
                <select value={editing.postAccess} onChange={e => setEditing({ ...editing, postAccess: e.target.value as Category["postAccess"] })}>
                  <option value="members">Members who can read it</option>
                  <option value="staff">Staff only (announcements)</option>
                </select>
              </label>
            </div>
            <label className="adm-check"><input type="checkbox" checked={!!editing.archived} onChange={e => setEditing({ ...editing, archived: e.target.checked })} /> Archived</label>
            <div className="adm-actions">
              <button className="adm-btn" onClick={save} disabled={saving || !editing.name || !editing.slug}>{saving ? <><Spinner /> Saving…</> : "Save category"}</button>
              <button className="adm-btn adm-btn--secondary" onClick={() => setEditing(null)}>Cancel</button>
            </div>
          </div>
        </Card>
      )}

      {grantsFor && <GrantsCard secret={secret} onError={onError} category={grantsFor} onClose={() => setGrantsFor(null)} onChanged={onSaved} />}
    </div>
  );
}

function GrantsCard({ secret, onError, category, onClose, onChanged }: { secret: string; onError: (e: unknown) => string; category: Category; onClose: () => void; onChanged: () => Promise<void> }) {
  const [grants, setGrants] = useState<{ memberId: string; email: string; handle: string | null; expiresAt: number | null; grantedBy: string }[] | null>(null);
  const [email, setEmail] = useState("");
  const [days, setDays] = useState("");
  const [message, setMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const load = useCallback(async () => {
    try { setGrants((await adminFetch(secret, `/api/admin/forum?view=grants&category=${category.id}`)).grants); }
    catch (e) { setMessage({ tone: "bad", text: onError(e) }); }
  }, [secret, onError, category.id]);
  useEffect(() => { void load(); }, [load]);
  const post = async (body: Record<string, unknown>, done: string) => {
    setMessage(null);
    try { await adminFetch(secret, "/api/admin/forum", { method: "POST", body: JSON.stringify(body) }); setMessage({ tone: "good", text: done }); await load(); await onChanged(); }
    catch (e) { setMessage({ tone: "bad", text: onError(e) }); }
  };
  return (
    <Card title={`Who can read “${category.name}”`} description="Staff always can. Add members by the email they sign in with; leave days empty for no end date."
      actions={<button className="adm-btn adm-btn--secondary adm-btn--small" onClick={onClose}>Close</button>}>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <div className="adm-toolbar">
        <input type="email" placeholder="member@example.com" value={email} onChange={e => setEmail(e.target.value)} style={{ minWidth: 240 }} />
        <input type="number" min={1} placeholder="Days (optional)" value={days} onChange={e => setDays(e.target.value)} style={{ width: 150 }} />
        <button className="adm-btn adm-btn--small" disabled={!email.includes("@")} onClick={() => post({ action: "grant", categoryId: category.id, email, days: days ? Number(days) : null }, `${email} can read it now.`).then(() => { setEmail(""); setDays(""); })}>Let in</button>
      </div>
      {!grants ? <Empty><Spinner /></Empty> : grants.length === 0 ? <Empty>Nobody has been let in yet.</Empty> : (
        <div className="adm-table-wrap">
          <table>
            <thead><tr><th>Member</th><th>Until</th><th>Added by</th><th /></tr></thead>
            <tbody>
              {grants.map(g => (
                <tr key={g.memberId}>
                  <td>{g.handle ? `@${g.handle}` : <span className="adm-muted">(not joined yet)</span>}<div className="adm-muted" style={{ fontSize: 12.5 }}>{g.email}</div></td>
                  <td className="adm-muted">{g.expiresAt ? day(g.expiresAt) : "No end date"}</td>
                  <td className="adm-muted">{g.grantedBy}</td>
                  <td style={{ textAlign: "right" }}><button className="adm-btn adm-btn--danger adm-btn--small" onClick={() => post({ action: "revoke", categoryId: category.id, memberId: g.memberId }, "Access removed.")}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

// ── People ───────────────────────────────────────────────────────────────────

function PeopleTab({ secret, onError }: { secret: string; onError: (e: unknown) => string }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"moderator" | "admin">("moderator");
  const [message, setMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setPeople((await adminFetch<{ people: Person[] }>(secret, "/api/admin/forum?view=people")).people); }
    catch (e) { setMessage({ tone: "bad", text: onError(e) }); setPeople([]); }
  }, [secret, onError]);
  useEffect(() => { void load(); }, [load]);

  const mod = async (body: Record<string, unknown>, done: string) => {
    setBusy(true); setMessage(null);
    try { await adminFetch(secret, "/api/forum/mod", { method: "POST", body: JSON.stringify(body) }); setMessage({ tone: "good", text: done }); await load(); }
    catch (e) { setMessage({ tone: "bad", text: onError(e) }); }
    finally { setBusy(false); }
  };
  const ask = (label: string) => { const r = window.prompt(`${label}\n\nReason (the member sees it):`); return r && r.trim().length >= 3 ? r.trim() : null; };

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (people ?? []).filter(p => !q || `${p.handle ?? ""} ${p.email}`.toLowerCase().includes(q));
  }, [people, query]);

  async function addStaff(asRole: "moderator" | "admin" | null) {
    setBusy(true); setMessage(null);
    try {
      if (asRole) {
        const { memberId } = await adminFetch<{ memberId: string }>(secret, "/api/admin/forum", { method: "POST", body: JSON.stringify({ action: "findMember", email }) });
        await adminFetch(secret, "/api/forum/mod", { method: "POST", body: JSON.stringify({ action: "setRole", memberId, role: asRole }) });
        setMessage({ tone: "good", text: `${email} is now a forum ${asRole}. They pick a forum name at /forum.` });
      } else {
        await adminFetch(secret, "/api/admin/forum", { method: "POST", body: JSON.stringify({ action: "preapprove", email }) });
        setMessage({ tone: "good", text: `${email} is pre-approved: they can post as soon as they join.` });
      }
      setEmail("");
      await load();
    } catch (e) { setMessage({ tone: "bad", text: onError(e) }); }
    finally { setBusy(false); }
  }

  return (
    <div className="adm-stack">
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <Card title="Add staff or pre-approve someone" description="They need an account first: ask them to sign in once at sanctionnews.com/account. Give yourself a role here to use Staff preview.">
        <div className="adm-toolbar" style={{ marginBottom: 0 }}>
          <input type="email" placeholder="their sign-in email" value={email} onChange={e => setEmail(e.target.value)} style={{ minWidth: 260 }} />
          <select value={role} onChange={e => setRole(e.target.value as "moderator" | "admin")} style={{ width: "auto" }}>
            <option value="moderator">Moderator</option>
            <option value="admin">Forum admin</option>
          </select>
          <button className="adm-btn adm-btn--small" disabled={busy || !email.includes("@")} onClick={() => addStaff(role)}>Give role</button>
          <button className="adm-btn adm-btn--secondary adm-btn--small" disabled={busy || !email.includes("@")} onClick={() => addStaff(null)}>Pre-approve as member</button>
        </div>
      </Card>
      <Card flush title="Forum members" actions={<input type="search" placeholder="Search name or email" value={query} onChange={e => setQuery(e.target.value)} style={{ minWidth: 220 }} />}>
        {!people ? <Empty><Spinner /></Empty> : visible.length === 0 ? <Empty>{query ? "Nobody matches." : "Nobody has joined yet."}</Empty> : (
          <div className="adm-table-wrap">
            <table>
              <thead><tr><th>Member</th><th>Role</th><th>Trust</th><th>Standing</th><th>Points</th><th>Posts</th><th>Joined</th><th /></tr></thead>
              <tbody>
                {visible.map(p => (
                  <PersonRow key={p.memberId} p={p} open={open === p.memberId} busy={busy} onToggle={() => setOpen(open === p.memberId ? null : p.memberId)} mod={mod} ask={ask} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function PersonRow({ p, open, busy, onToggle, mod, ask }: {
  p: Person; open: boolean; busy: boolean; onToggle: () => void;
  mod: (body: Record<string, unknown>, done: string) => Promise<void>; ask: (label: string) => string | null;
}) {
  const [verified, setVerified] = useState(p.verifiedTitle ?? "");
  const [points, setPoints] = useState("");
  const name = p.handle ? `@${p.handle}` : p.email;
  const standingTone = p.standing === "active" ? "good" : p.standing === "pending" ? "warn" : p.standing === "muted" ? "warn" : "bad";
  const cells: ReactNode = (
    <tr>
      <td><strong style={{ fontWeight: 600 }}>{p.handle ? `@${p.handle}` : <span className="adm-muted">(no forum name yet)</span>}</strong><div className="adm-muted" style={{ fontSize: 12.5 }}>{p.email}{p.accountStatus === "disabled" ? " · account switched off" : ""}</div></td>
      <td>{p.role === "member" ? <span className="adm-muted">Member</span> : <Badge tone="accent">{p.role === "admin" ? "Forum admin" : "Moderator"}</Badge>}</td>
      <td>{p.rank}{p.trustOverride !== null && <div className="adm-muted" style={{ fontSize: 12 }}>set by admin</div>}</td>
      <td><Badge tone={standingTone as "good" | "warn" | "bad"}>{p.standing}</Badge></td>
      <td className="adm-muted">{p.points}</td>
      <td className="adm-muted">{p.posts}</td>
      <td className="nowrap adm-muted">{day(p.joinedAt)}</td>
      <td style={{ textAlign: "right" }}><button className="adm-btn adm-btn--secondary adm-btn--small" onClick={onToggle} aria-expanded={open}>{open ? "Close" : "Manage"}</button></td>
    </tr>
  );
  return (
    <>
      {cells}
      {open && (
        <tr>
          <td colSpan={8} style={{ background: "#f8f9fb" }}>
            <div className="adm-form" style={{ maxWidth: "none" }}>
              <div className="adm-actions">
                <label className="adm-field" style={{ minWidth: 180 }}>Role
                  <select value={p.role} disabled={busy} onChange={e => mod({ action: "setRole", memberId: p.memberId, role: e.target.value }, `${name} is now ${e.target.value === "member" ? "a member" : `a ${e.target.value === "admin" ? "forum admin" : "moderator"}`}.`)}>
                    <option value="member">Member</option><option value="moderator">Moderator</option><option value="admin">Forum admin</option>
                  </select>
                </label>
                <label className="adm-field" style={{ minWidth: 200 }}>Trust level
                  <select value={p.trustOverride === null ? "auto" : String(p.trustOverride)} disabled={busy}
                    onChange={e => mod({ action: "setTrust", memberId: p.memberId, level: e.target.value === "auto" ? null : Number(e.target.value) }, "Trust level saved.")}>
                    <option value="auto">Automatic (now {p.rank})</option>
                    {TRUST_NAMES.map((n, i) => <option key={n} value={i}>Always {n}</option>)}
                  </select>
                </label>
                <label className="adm-check" style={{ marginTop: 22 }}>
                  <input type="checkbox" checked={p.leaderConfirmed} disabled={busy} onChange={e => mod({ action: "confirmLeader", memberId: p.memberId, on: e.target.checked }, e.target.checked ? "Confirmed for Leader once they qualify." : "Leader confirmation removed.")} />
                  Confirmed for Leader
                </label>
                <label className="adm-check" style={{ marginTop: 22 }}>
                  <input type="checkbox" checked={p.founding} disabled={busy} onChange={e => mod({ action: "setBadges", memberId: p.memberId, founding: e.target.checked }, "Badge saved.")} />
                  Founding member
                </label>
              </div>
              <div className="adm-toolbar" style={{ marginBottom: 0 }}>
                <input placeholder="Verified professional: job title, employer" value={verified} onChange={e => setVerified(e.target.value)} style={{ minWidth: 320 }} />
                <button className="adm-btn adm-btn--secondary adm-btn--small" disabled={busy || verified === (p.verifiedTitle ?? "")} onClick={() => mod({ action: "setBadges", memberId: p.memberId, verifiedTitle: verified }, verified ? "Verified badge saved." : "Verified badge removed.")}>Save badge</button>
                <input type="number" placeholder="± points" value={points} onChange={e => setPoints(e.target.value)} style={{ width: 110 }} />
                <button className="adm-btn adm-btn--secondary adm-btn--small" disabled={busy || !Number(points)} onClick={() => { const r = window.prompt("Reason for the adjustment (logged):"); if (r && r.trim().length >= 3) void mod({ action: "adjustPoints", memberId: p.memberId, amount: Number(points), reason: r.trim() }, "Points adjusted.").then(() => setPoints("")); }}>Adjust points</button>
              </div>
              <div className="adm-actions">
                {p.status === "pending" && <button className="adm-btn adm-btn--small" disabled={busy} onClick={() => mod({ action: "approve", memberId: p.memberId }, `${name} approved.`)}>Approve</button>}
                <button className="adm-btn adm-btn--secondary adm-btn--small" disabled={busy || !p.handle} onClick={() => { const r = ask(`Warn ${name}`); if (r) void mod({ action: "warn", memberId: p.memberId, reason: r }, "Warning sent."); }}>Warn</button>
                {p.mutedUntil && p.mutedUntil > Date.now() / 1000
                  ? <button className="adm-btn adm-btn--secondary adm-btn--small" disabled={busy} onClick={() => mod({ action: "unmute", memberId: p.memberId }, "Mute lifted.")}>Lift mute ({day(p.mutedUntil)})</button>
                  : <button className="adm-btn adm-btn--secondary adm-btn--small" disabled={busy || !p.handle} onClick={() => { const d = Number(window.prompt(`Mute ${name} for how many days (1–${MOD_LIMITS.muteDays})?`, "3")); const r = d ? ask(`Mute ${name} for ${d} days`) : null; if (r) void mod({ action: "mute", memberId: p.memberId, days: d, reason: r }, "Muted."); }}>Mute…</button>}
                {p.suspendedUntil && p.suspendedUntil > Date.now() / 1000
                  ? <button className="adm-btn adm-btn--secondary adm-btn--small" disabled={busy} onClick={() => mod({ action: "unsuspend", memberId: p.memberId }, "Suspension lifted.")}>Lift suspension ({day(p.suspendedUntil)})</button>
                  : <button className="adm-btn adm-btn--secondary adm-btn--small" disabled={busy || !p.handle} onClick={() => { const d = Number(window.prompt(`Suspend ${name} for how many days (1–${MOD_LIMITS.suspendDays})?`, "7")); const r = d ? ask(`Suspend ${name} for ${d} days`) : null; if (r) void mod({ action: "suspend", memberId: p.memberId, days: d, reason: r }, "Suspended."); }}>Suspend…</button>}
                {p.status === "banned"
                  ? <button className="adm-btn adm-btn--secondary adm-btn--small" disabled={busy} onClick={() => mod({ action: "unban", memberId: p.memberId }, "Ban lifted.")}>Lift ban</button>
                  : <button className="adm-btn adm-btn--danger adm-btn--small" disabled={busy || !p.handle} onClick={() => { const r = ask(`Ban ${name} from the forum`); if (r) void mod({ action: "ban", memberId: p.memberId, reason: r }, "Banned from the forum."); }}>Ban from forum</button>}
                {p.handle && <a className="adm-btn adm-btn--secondary adm-btn--small" href={`/forum/u/${encodeURIComponent(p.handle)}`} target="_blank" rel="noreferrer" style={{ textDecoration: "none" }}>Profile ↗</a>}
              </div>
              <p className="adm-muted" style={{ margin: 0, fontSize: 12.5 }}>To stop someone signing in at all, switch their account off under Members.</p>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

// ── Log ──────────────────────────────────────────────────────────────────────

function LogTab({ secret, onError }: { secret: string; onError: (e: unknown) => string }) {
  const [log, setLog] = useState<LogEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    adminFetch<{ log: LogEntry[] }>(secret, "/api/forum/mod?log=1").then(d => setLog(d.log)).catch(e => setError(onError(e)));
  }, [secret, onError]);
  return (
    <Card title="Staff log" description="Every staff action, newest first (last 300).">
      {error && <Notice tone="bad">{error}</Notice>}
      {!log && !error ? <Empty><Spinner /></Empty> : log && <div className="fm"><style>{FORUM_CSS}</style><LogTable entries={log} /></div>}
    </Card>
  );
}
