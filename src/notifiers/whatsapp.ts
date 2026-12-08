/**
 * WhatsApp Notifier — via Twilio's WhatsApp API (same Twilio account as
 * twilio.ts's SMS notifier, different "from" sender and a "whatsapp:" prefix
 * on phone numbers; same Messages.json endpoint under the hood).
 *
 * Setup:
 *   1. In the Twilio console, enable a WhatsApp sender — for testing, Twilio
 *      provides a shared sandbox number for free (the recipient has to send
 *      the sandbox's join code once via WhatsApp first); for production,
 *      apply for your own WhatsApp Business sender.
 *   2. Set TWILIO_WHATSAPP_FROM to that sender number, e.g. +14155238886
 *      (do NOT include the "whatsapp:" prefix — it's added automatically).
 *
 * Environment variables:
 *   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN   — shared with twilio.ts
 *   TWILIO_WHATSAPP_FROM                    — your WhatsApp-enabled sender
 *   ALERT_WHATSAPP_TO_NUMBERS               — optional static comma-separated list
 *
 * Recipients normally come from app/subscribe (public registration, approved
 * by the site owner via email) rather than a static env list — see
 * listApprovedByChannel below.
 */

import type { Notifier, NotifyResult, NotifyOptions } from "./types";
import { buildAlertKey, type ScoredArticle } from "../lib/alert-scorer";
import { formatAlert }                 from "./format";
import { listApprovedByChannel }       from "../lib/subscribers";
import { mergeRecipients } from "../lib/alert-categories";
import { articlesForSubscriber } from "../lib/alert-sources";

export class WhatsAppNotifier implements Notifier {
  id   = "whatsapp";
  name = "WhatsApp (Twilio)";

  isConfigured(): boolean {
    return !!(
      process.env.TWILIO_ACCOUNT_SID &&
      process.env.TWILIO_AUTH_TOKEN &&
      process.env.TWILIO_WHATSAPP_FROM
    );
  }

  async send(articles: ScoredArticle[], appUrl: string, options: NotifyOptions = { defaultMinScore: 65, maxAlertsPerRun: 5 }): Promise<NotifyResult> {
    const sid  = process.env.TWILIO_ACCOUNT_SID!;
    const token = process.env.TWILIO_AUTH_TOKEN!;
    const from = `whatsapp:${process.env.TWILIO_WHATSAPP_FROM!}`;

    const staticNumbers = (process.env.ALERT_WHATSAPP_TO_NUMBERS ?? "")
      .split(",").map(n => n.trim()).filter(Boolean);
    const approved = await listApprovedByChannel("whatsapp").catch(() => []);
    const dynamic = approved
      .filter(s => !!s.phone)
      .map(s => ({ to: s.phone as string, sections: s.sections, sourceGroups: s.sourceGroups, programs: s.programs, minAlertScore: s.minAlertScore }));
    const recipients = mergeRecipients(staticNumbers, dynamic, options.defaultMinScore, options.ownerPolicy);

    if (recipients.length === 0) {
      return {
        channel: this.name,
        success: false,
        recipients: 0,
        error: "No WhatsApp recipients — set ALERT_WHATSAPP_TO_NUMBERS or approve a WhatsApp subscriber via /subscribe",
      };
    }

    const url  = `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`;
    const auth = btoa(`${sid}:${token}`);
    let sent   = 0;
    let lastError = "";
    const deliveries: { recipient: string; alertKeys: string[] }[] = [];

    for (const recipient of recipients) {
      const mine = articlesForSubscriber(articles, recipient)
        .filter(article => options.shouldSend?.(this.id, recipient.to, buildAlertKey(article.article)) ?? true)
        .slice(0, options.maxAlertsPerRun);
      if (mine.length === 0) continue; // nothing in this recipient's categories
      const to = recipient.to;
      const deliveredKeys: string[] = [];

      for (const sa of mine) {
        const { plain } = formatAlert(sa, appUrl);
        const body = plain.slice(0, 1500); // WhatsApp allows much longer bodies than SMS
        try {
          const res = await fetch(url, {
            method: "POST",
            headers: {
              "Authorization": `Basic ${auth}`,
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({ To: `whatsapp:${to}`, From: from, Body: body }).toString(),
          });
          const data = await res.json() as { sid?: string; message?: string; code?: number };
          if (res.ok && data.sid) {
            sent++;
            deliveredKeys.push(buildAlertKey(sa.article));
            console.log(`[whatsapp] Sent to ${to}: ${data.sid}`);
          } else {
            // Common WhatsApp codes: 63016 (no template / outside 24h window),
            // 63007 (sender not a WhatsApp sender), 21910 (from/to mismatch).
            lastError = `${data.code ?? res.status}: ${data.message ?? "unknown"}`;
            console.error(`[whatsapp] Error to ${to}: ${lastError}`);
          }
        } catch (e) {
          lastError = String(e);
          console.error(`[whatsapp] Fetch error to ${to}:`, e);
        }
      }
      if (deliveredKeys.length > 0) deliveries.push({ recipient: to, alertKeys: deliveredKeys });
    }

    return {
      channel: this.name,
      success: sent > 0,
      recipients: sent,
      deliveries,
      error: sent === 0
        ? `0 delivered — last Twilio error: ${lastError || "no articles matched any recipient's categories"}`
        : undefined,
    };
  }
}
