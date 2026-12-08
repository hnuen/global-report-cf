/**
 * /api/account/alerts — a member manages the alert subscriptions registered
 * with their email address (sign-up at /subscribe).
 *   GET     list them
 *   PATCH   { id, categories, programs, sourceGroups } — the member's own choices
 *   DELETE  { id } — stop an approved subscription, or withdraw a pending request
 * The minimum alert score and approval stay with the admin.
 */
import { NextRequest } from "next/server";
import { ALERT_CATEGORIES, categoriesToSections, sectionsToCategoryKeys, validateCategoryKeys } from "@/src/lib/alert-categories";
import { compactPrograms, validatePrograms } from "@/src/lib/alert-programs";
import { compactSourceSelection, sourceUnitsFor, validateSourceGroups } from "@/src/lib/alert-sources";
import { deleteSubscriber, getSubscriber, listSubscribersByEmail, revokeSubscriber, updateSubscriberChoices, type Subscriber } from "@/src/lib/subscribers";
import { crossSite, readJson, renewal, reply, requireMember } from "@/src/lib/member-http";

export const dynamic = "force-dynamic";

const mask = (value: string, keep = 4) => value.length <= keep ? value : `${"•".repeat(Math.min(6, value.length - keep))}${value.slice(-keep)}`;

function contactOf(sub: Subscriber): string {
  if (sub.channel === "telegram") return sub.telegramChatId ? `Telegram chat ${mask(sub.telegramChatId)}` : "Telegram (not linked yet)";
  if (sub.channel === "ntfy") return sub.ntfyTopic ? `ntfy topic ${sub.ntfyTopic.slice(0, 6)}…` : "ntfy";
  return `${sub.channel === "sms" ? "SMS" : "WhatsApp"} ${mask(sub.phone ?? "")}`;
}

const view = (sub: Subscriber) => ({
  id: sub.id,
  channel: sub.channel,
  contact: contactOf(sub),
  status: sub.status,
  categories: sectionsToCategoryKeys(sub.sections).length ? sectionsToCategoryKeys(sub.sections) : ALERT_CATEGORIES.map(c => c.key),
  programs: validatePrograms(sub.programs ?? []),
  sources: sourceUnitsFor(sub.sourceGroups),
  createdAt: sub.createdAt,
});

async function ownSubscription(id: unknown, email: string): Promise<Subscriber | null> {
  if (typeof id !== "string" || !id || id.length > 100) return null;
  const sub = await getSubscriber(id);
  return sub && (sub.email ?? "").trim().toLowerCase() === email ? sub : null;
}

export async function GET(request: NextRequest) {
  const signedIn = await requireMember(request);
  if (signedIn instanceof Response) return signedIn;
  const subs = await listSubscribersByEmail(signedIn.member.email);
  return reply({ subscriptions: subs.sort((a, b) => b.createdAt - a.createdAt).map(view) }, 200, renewal(signedIn));
}

export async function PATCH(request: NextRequest) {
  const refused = crossSite(request);
  if (refused) return refused;
  const signedIn = await requireMember(request);
  if (signedIn instanceof Response) return signedIn;
  const body = await readJson(request);
  const sub = await ownSubscription(body.id, signedIn.member.email);
  if (!sub || sub.status === "denied" || sub.status === "revoked") return reply({ error: "Subscription not found." }, 404);

  const categories = validateCategoryKeys(body.categories);
  if (categories.length === 0) return reply({ error: "Pick at least one alert category." }, 400);
  const sources = sourceUnitsFor(validateSourceGroups(body.sourceGroups), []);
  if (sources.length === 0) return reply({ error: "Pick at least one source." }, 400);
  const programs = categories.includes("sanctions") ? compactPrograms(body.programs) ?? [] : [];
  if (categories.includes("sanctions") && Array.isArray(body.programs) && body.programs.length > 0 && validatePrograms(body.programs).length === 0) {
    return reply({ error: "Pick at least one sanctions program." }, 400);
  }

  const updated = await updateSubscriberChoices(sub.id, {
    sections: categoriesToSections(categories),
    sourceGroups: compactSourceSelection(sources),
    programs,
  });
  if (!updated) return reply({ error: "Subscription not found." }, 404);
  return reply({ ok: true, subscription: view(updated) }, 200, renewal(signedIn));
}

export async function DELETE(request: NextRequest) {
  const refused = crossSite(request);
  if (refused) return refused;
  const signedIn = await requireMember(request);
  if (signedIn instanceof Response) return signedIn;
  const body = await readJson(request);
  const sub = await ownSubscription(body.id, signedIn.member.email);
  if (!sub) return reply({ error: "Subscription not found." }, 404);
  if (sub.status === "approved") await revokeSubscriber(sub.id);
  else if (sub.status === "pending_approval" || sub.status === "pending_telegram_link") await deleteSubscriber(sub.id);
  else return reply({ error: "This subscription is already stopped." }, 400);
  return reply({ ok: true }, 200, renewal(signedIn));
}
