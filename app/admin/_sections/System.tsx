"use client";
import { useCallback, useEffect, useState } from "react";
import type { SectionProps } from "../page";
import { adminFetch, Badge, Card, Empty, Notice, PageHeader, Spinner, TabPanel, Tabs, timeAgo } from "../_ui";

interface Health {
  storage?: { id: string; healthy: boolean }[];
  notifiers?: { id: string; name: string; configured: boolean }[];
  hasAnthropicKey?: boolean; hasGeminiKey?: boolean; hasTelegram?: boolean; hasUpstash?: boolean;
  timestamp?: string;
}
interface Debug { UPSTASH_REDIS_REST_URL: string; upstashPingTest: string; storageLoad: string }

const STORAGE_LABEL: Record<string, string> = { "cloudflare-d1": "Cloudflare D1 (main database)", memory: "In-memory fallback", upstash: "Upstash Redis" };

export default function SystemSection({ secret, onError, tab, setTab }: SectionProps) {
  const [health, setHealth] = useState<Health | null>(null);
  const [debug, setDebug] = useState<Debug | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const [h, d] = await Promise.all([
        fetch("/api/health", { cache: "no-store" }).then(r => r.json()),
        adminFetch<Debug>(secret, "/api/debug"),
      ]);
      setHealth(h); setDebug(d);
    } catch (e) { setError(onError(e)); }
    finally { setLoading(false); }
  }, [secret, onError]);
  useEffect(() => { load(); }, [load]);

  const upstashSet = debug?.UPSTASH_REDIS_REST_URL === "SET";
  const upstashOk = debug?.upstashPingTest.startsWith("OK");
  const active = ["storage", "channels", "ai", "shortcuts"].includes(tab) ? tab : "storage";
  const channelsOn = (health?.notifiers ?? []).filter(n => n.configured).length;

  return (
    <>
      <PageHeader eyebrow="Site" title="System" description="What the site is connected to and whether it's healthy."
        actions={<button className="adm-btn adm-btn--secondary" onClick={load} disabled={loading}>{loading ? <Spinner /> : "Reload"}</button>} />
      {error && <Notice tone="bad">{error}</Notice>}

      <Tabs label="System" active={active} onChange={setTab} tabs={[
        { key: "storage", label: "Storage" },
        { key: "channels", label: "Alert channels", count: health ? channelsOn : null },
        { key: "ai", label: "AI" },
        { key: "shortcuts", label: "Shortcuts" },
      ]} />
      <TabPanel tab={active}>
      {active === "storage" && (
        <Card flush title="Storage" description={health?.timestamp ? `Checked ${timeAgo(health.timestamp)}` : undefined}>
          {!health ? <Empty><Spinner /></Empty> : (
            <table>
              <tbody>
                {(health.storage ?? []).map(s => (
                  <tr key={s.id}><td>{STORAGE_LABEL[s.id] ?? s.id}</td><td style={{ textAlign: "right" }}><Badge tone={s.healthy ? "good" : "bad"}>{s.healthy ? "Healthy" : "Problem"}</Badge></td></tr>
                ))}
                <tr>
                  <td>Upstash Redis (old, read-only migration source)
                    <div className="adm-muted" style={{ fontSize: 12.5 }}>{!debug ? "…" : !upstashSet ? "Not connected — nothing left to migrate." : upstashOk ? "Still connected. Safe to remove once you're happy all data moved to D1." : `Connected but not answering: ${debug.upstashPingTest}`}</div>
                  </td>
                  <td style={{ textAlign: "right" }}>{debug && <Badge tone={!upstashSet ? "neutral" : upstashOk ? "good" : "warn"}>{!upstashSet ? "Not set" : upstashOk ? "Reachable" : "Unreachable"}</Badge>}</td>
                </tr>
                <tr><td>Saved briefing<div className="adm-muted" style={{ fontSize: 12.5 }}>{debug?.storageLoad ?? "…"}</div></td><td /></tr>
              </tbody>
            </table>
          )}
        </Card>
      )}

      {active === "channels" && (
        <Card flush title="Alert channels" description="Set with environment variables in Cloudflare.">
          {!health ? <Empty><Spinner /></Empty> : (
            <table>
              <tbody>
                {(health.notifiers ?? []).map(n => (
                  <tr key={n.id}><td>{n.name}</td><td style={{ textAlign: "right" }}><Badge tone={n.configured ? "good" : "neutral"}>{n.configured ? "On" : "Not set up"}</Badge></td></tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {active === "ai" && (
        <Card flush title="AI summaries">
          {!health ? <Empty><Spinner /></Empty> : (
            <table>
              <tbody>
                <tr><td>Anthropic (Claude) key</td><td style={{ textAlign: "right" }}><Badge tone={health.hasAnthropicKey ? "good" : "neutral"}>{health.hasAnthropicKey ? "Set" : "Not set"}</Badge></td></tr>
                <tr><td>Gemini key (on the site)<div className="adm-muted" style={{ fontSize: 12.5 }}>The GitHub refresh uses its own Gemini key.</div></td><td style={{ textAlign: "right" }}><Badge tone={health.hasGeminiKey ? "good" : "neutral"}>{health.hasGeminiKey ? "Set" : "Not set"}</Badge></td></tr>
              </tbody>
            </table>
          )}
        </Card>
      )}

      {active === "shortcuts" && (
        <Card title="Shortcuts">
          <dl className="adm-kv">
            <dt>Public site</dt><dd><a href="/" target="_blank" rel="noreferrer">sanctionnews.com ↗</a></dd>
            <dt>Sign-up form</dt><dd><a href="/subscribe" target="_blank" rel="noreferrer">/subscribe ↗</a></dd>
            <dt>Privacy page</dt><dd><a href="/privacy" target="_blank" rel="noreferrer">/privacy ↗</a></dd>
            <dt>Code &amp; runs</dt><dd><a href="https://github.com/hnuen/global-report-cf/actions" target="_blank" rel="noreferrer">GitHub Actions ↗</a></dd>
            <dt>Hosting</dt><dd><a href="https://dash.cloudflare.com/" target="_blank" rel="noreferrer">Cloudflare dashboard ↗</a></dd>
          </dl>
        </Card>
      )}
      </TabPanel>
    </>
  );
}
