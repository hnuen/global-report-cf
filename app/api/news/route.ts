import { articleTime, canonicalUrl } from "@/src/lib/top-stories";
// v5 - merge 6-month article library into response so history survives full refreshes
import { NextResponse } from "next/server";
import { loadBriefing }  from "@/src/lib/orchestrator";
import { loadArticleLibrary } from "@/src/lib/article-library";
import { SEED_DATA }     from "@/src/lib/seed";
import { isDisplayableNewsArticle } from "@/src/lib/text-quality";
import { hasSecret } from "@/src/lib/request-auth";

export const revalidate = 0;
export const dynamic = "force-dynamic";

const PUBLIC_CACHE = { "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=900" };
const NO_CACHE = { "Cache-Control": "no-store, no-cache, must-revalidate", "Pragma": "no-cache" };
const PUBLIC_HISTORY_PER_SECTION = 100;

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const archiveRequested = url.searchParams.get("archive") === "1";
    const forceFresh = url.searchParams.get("fresh") === "1";
    if (archiveRequested && !hasSecret(request, process.env.CRON_SECRET, "x-cron-secret")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_CACHE });
    }

    const briefing = await loadBriefing();
    const source = briefing ?? SEED_DATA;
    const data = { ...source, articles: [...(source.articles ?? [])] };
    // Merge 6-month article library so historical articles survive full
    // briefing replacements (merge=false Gemini runs wipe current articles).
    try {
      // Normal page traffic only needs recent history. Loading the entire
      // multi-megabyte archive on every browser poll exhausted Upstash
      // bandwidth. The authenticated weekly backup remains able to request
      // the complete library with ?archive=1.
      const library = await loadArticleLibrary(
        archiveRequested
          ? { archive: true }
          : { limitPerSection: PUBLIC_HISTORY_PER_SECTION }
      );
      if (library.length > 0 && data.articles?.length) {
        const seen = new Set<string>();
        for (const a of data.articles) {
          if (a.sourceUrl) seen.add(canonicalUrl(a.sourceUrl) || a.sourceUrl);
          else if (a.headline)  seen.add(a.headline.slice(0, 80).toLowerCase());
        }
        const extra = library.filter((a: any) =>
          a.sourceUrl ? !seen.has(canonicalUrl(a.sourceUrl) || a.sourceUrl) :
          !(a.headline  && seen.has((a.headline as string).slice(0, 80).toLowerCase()))
        );
        if (extra.length > 0) data.articles = [...data.articles, ...extra];
      }
    } catch { /* non-fatal — fall back to briefing-only */ }

    // Sort newest first, reassign sequential IDs
    if (data.articles) {
      data.articles = [...data.articles]
        .filter(isDisplayableNewsArticle)
        .sort((a, b) => articleTime(b) - articleTime(a))
        .map((a, i) => ({ ...a, id: i + 1 }));
    }
    return NextResponse.json(data, { headers: archiveRequested || forceFresh ? NO_CACHE : PUBLIC_CACHE });
  } catch (e) {
    return NextResponse.json(SEED_DATA, { headers: PUBLIC_CACHE });
  }
}
