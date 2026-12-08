import { isEmailConfigured } from "@/src/lib/email";
import { accountSecret } from "@/src/lib/members";
import { reply, turnstileSiteKey } from "@/src/lib/member-http";

export const dynamic = "force-dynamic";

/** What the sign-in page needs to know before showing the form. */
export async function GET() {
  return reply({
    accountsReady: !!accountSecret(),
    emailReady: isEmailConfigured() || process.env.ACCOUNT_DEV_CODES === "1",
    turnstileSiteKey: turnstileSiteKey(),
  });
}
