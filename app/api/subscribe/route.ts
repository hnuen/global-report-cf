// Public endpoint — anyone can register a phone number or Telegram account
// to receive Global Report alerts. WhatsApp/SMS registrations go straight to
// "pending_approval" and email the site owner immediately. Telegram
// registrations can't be approved yet at this point — a bot can only message
// a chat_id, not a phone number, so the registrant has to open a deep link
// and hit "Start" first (handled by app/api/telegram-webhook). The frontend
// shows that deep link using the telegramDeepLink field in the response.
import { NextRequest, NextResponse } from "next/server";
import { createPhoneSubscriber, createTelegramSubscriber, createNtfySubscriber, type SubscriberChannel } from "@/src/lib/subscribers";
import { sendApprovalEmail, isApprovalEmailConfigured } from "@/src/lib/approval-email";
import { checkRateLimit, getClientIp } from "@/src/lib/rate-limit";
import { validateCategoryKeys, categoriesToSections } from "@/src/lib/alert-categories";
import { compactPrograms } from "@/src/lib/alert-programs";

export const dynamic = "force-dynamic";

// Loose E.164 check — leading +, 8-15 digits total. Good enough to catch
// typos without rejecting legitimate international formats.
const PHONE_PATTERN = /^\+[1-9]\d{7,14}$/;

// Loose email sanity check — not full RFC 5322, just enough to reject junk
// and HTML payloads before the value is stored and later emailed/rendered.
const EMAIL_PATTERN = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({})) as {
      channel?: string; phone?: string; name?: string; email?: string; website?: string;
      categories?: string[];
      programs?: string[];
    };

    // Honeypot — same pattern as /api/contact: real users never see/fill
    // this field; bots that auto-fill every field trip it. Pretend success.
    if ((body.website ?? "").trim() !== "") {
      return NextResponse.json({ ok: true, status: "pending_approval" });
    }

    // Per-IP rate limit — every registration writes to Redis and emails the
    // site owner via Resend, so an unthrottled bot could flood both.
    const ip = getClientIp(request);
    const allowed = await checkRateLimit(`subscribe_rl:${ip}`, 5, 60 * 60);
    if (!allowed) {
      return NextResponse.json(
        { error: "Too many registration attempts from this network — please try again later." },
        { status: 429 }
      );
    }

    const channel = body.channel as SubscriberChannel;
    const name  = (body.name  ?? "").trim().slice(0, 80) || undefined;
    const email = (body.email ?? "").trim().slice(0, 200) || undefined;

    if (email && !EMAIL_PATTERN.test(email)) {
      return NextResponse.json({ error: "That email address doesn't look valid." }, { status: 400 });
    }

    // Category selection is required — the subscriber must choose at least one
    // alert category. Expand the chosen categories to internal sections, which
    // is what the notifier dispatch filters on.
    const categories = validateCategoryKeys(body.categories);
    if (categories.length === 0) {
      return NextResponse.json(
        { error: "Please choose at least one alert category." },
        { status: 400 }
      );
    }
    const sections = categoriesToSections(categories);
    // Programs narrow the Sanctions & Penalties category only; all/none = every program.
    const programs = categories.includes("sanctions") ? compactPrograms(body.programs) ?? undefined : undefined;

    if (!["telegram", "whatsapp", "sms", "ntfy"].includes(channel)) {
      return NextResponse.json({ error: "channel must be telegram, whatsapp, sms, or ntfy" }, { status: 400 });
    }

    if (channel === "telegram") {
      const botUsername = process.env.TELEGRAM_BOT_USERNAME;
      if (!botUsername) {
        return NextResponse.json(
          { error: "Telegram registration isn't set up yet (TELEGRAM_BOT_USERNAME missing)" },
          { status: 503 }
        );
      }
      const sub = await createTelegramSubscriber(name, email, sections, programs);
      const telegramDeepLink = `https://t.me/${botUsername}?start=${sub.telegramLinkCode}`;
      return NextResponse.json({
        ok: true,
        status: sub.status,
        telegramDeepLink,
        message: "Open Telegram and tap Start to finish registering — your request will then go to the site owner for approval.",
      });
    }

    // ntfy — topic is generated server-side and emailed after approval
    if (channel === "ntfy") {
      const sub = await createNtfySubscriber(name, email, sections, programs);
      if (!isApprovalEmailConfigured()) {
        return NextResponse.json({
          ok: true, status: sub.status,
          warning: "Saved, but the site owner's approval email isn't configured yet.",
        });
      }
      const emailResult = await sendApprovalEmail(sub);
      return NextResponse.json({
        ok: true, status: sub.status,
        message: "Request sent — you'll start receiving alerts once the site owner approves it.",
        ...(emailResult.ok ? {} : { warning: `Saved, but the approval email failed: ${emailResult.error}` }),
      });
    }

    // whatsapp / sms — require a phone number, approval email goes out now
    const phone = (body.phone ?? "").trim();
    if (!PHONE_PATTERN.test(phone)) {
      return NextResponse.json(
        { error: "phone must be in international format, e.g. +14155551234" },
        { status: 400 }
      );
    }

    const sub = await createPhoneSubscriber(channel as "whatsapp" | "sms", phone, name, email, sections, programs);

    if (!isApprovalEmailConfigured()) {
      // Subscriber is still saved as pending_approval — just nobody got
      // notified. Surface this clearly rather than silently losing the request.
      return NextResponse.json({
        ok: true,
        status: sub.status,
        warning: "Saved, but the site owner's approval email isn't configured yet — this request won't be seen until that's set up.",
      });
    }

    const emailResult = await sendApprovalEmail(sub);
    return NextResponse.json({
      ok: true,
      status: sub.status,
      message: "Request sent — you'll start receiving alerts once the site owner approves it.",
      ...(emailResult.ok ? {} : { warning: `Saved, but the approval email failed to send: ${emailResult.error}` }),
    });
  } catch (e) {
    console.error("[subscribe]", String(e));
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
