/**
 * World-region filters for the Regions tab.
 *
 * Most Regions-section stories come from general news feeds (BBC, Al Jazeera,
 * Guardian…) that label everything "International", and headlines name
 * countries ("DR Congo", "Gaza", "Nepal"), not regions. The old filter only
 * looked for the literal tab name ("africa", "south asia") in the label or
 * headline, so most tabs were empty (Dec 3 2026: 106 of 112 stories were
 * "International"; South Asia / Southeast Asia / UK / US tabs showed 0).
 *
 * Each tab now has a country/city/leader keyword list, matched as whole words
 * against the region label, headline and first body paragraph.
 * "Global" = stories that match none of the named regions.
 */

export const WORLD_REGION_TABS = [
  "All", "Africa", "Middle East", "Europe", "United Kingdom", "United States",
  "Latin America", "East Asia", "Southeast Asia", "South Asia", "Central Asia", "Global",
] as const;

export const WORLD_REGION_MATCH: Record<string, string[]> = {
  "Africa": [
    "africa", "african", "sahel", "darfur", "nigeria", "nigerian", "kenya", "kenyan", "ethiopia", "ethiopian",
    "somalia", "somali", "mogadishu", "sudan", "sudanese", "south sudan", "congo", "DRC", "kinshasa", "goma",
    "egypt", "egyptian", "cairo", "giza", "libya", "libyan", "tunisia", "algeria", "morocco", "senegal", "mali",
    "niger", "burkina faso", "chad", "cameroon", "ghana", "ivory coast", "côte d'ivoire", "tanzania", "tanzanian",
    "uganda", "rwanda", "burundi", "mozambique", "zimbabwe", "zambia", "angola", "namibia", "botswana", "malawi",
    "eritrea", "djibouti", "ramaphosa", "abiy", "kabila", "al-shabaab",
  ],
  "Middle East": [
    "middle east", "israel", "israeli", "gaza", "west bank", "palestine", "palestinian", "palestinians",
    "lebanon", "lebanese", "hezbollah", "hizballah", "syria", "syrian", "iraq", "iraqi", "iran", "iranian",
    "tehran", "IRGC", "yemen", "yemeni", "houthi", "houthis", "saudi", "riyadh", "aramco", "UAE", "emirati",
    "dubai", "abu dhabi", "qatar", "doha", "kuwait", "bahrain", "oman", "jordan", "turkey", "turkish", "türkiye",
    "ankara", "istanbul", "netanyahu", "hamas", "eisenkot",
  ],
  "Europe": [
    "europe", "european", "EU", "brussels", "france", "french", "paris", "marseille", "macron", "germany",
    "german", "germans", "berlin", "spain", "spanish", "madrid", "italy", "italian", "rome", "vatican", "poland",
    "polish", "krakow", "warsaw", "netherlands", "dutch", "belgium", "sweden", "swedish", "norway", "norwegian",
    "denmark", "finland", "greece", "greek", "crete", "portugal", "portuguese", "austria", "switzerland",
    "ireland", "irish", "hungary", "czech", "romania", "bulgaria", "moldova", "ukraine", "ukrainian", "kyiv",
    "russia", "russian", "moscow", "kremlin", "putin", "balkans", "serbia", "kosovo", "bosnia", "belarus",
  ],
  "United Kingdom": [
    "united kingdom", "UK", "britain", "british", "london", "england", "english", "scotland", "scottish",
    "wales", "welsh", "northern ireland", "downing street", "westminster", "starmer", "OFSI", "hm treasury",
  ],
  "United States": [
    "united states", "U.S.", "US", "USA", "american", "americans", "washington", "white house", "congress",
    "senate", "trump", "hegseth", "rubio", "republican", "republicans", "democrat", "democrats",
    "midterm", "midterms", "FBI", "ICE", "pentagon", "texas", "california", "californian", "florida",
    "new york", "los angeles", "LAX", "houston", "chicago", "north carolina",
  ],
  "Latin America": [
    "latin america", "south america", "central america", "caribbean", "mexico", "mexican", "brazil",
    "brazilian", "argentina", "argentine", "buenos aires", "milei", "chile", "chilean", "peru", "peruvian",
    "colombia", "colombian", "venezuela", "venezuelan", "maduro", "bolivia", "bolivian", "paraguay",
    "uruguay", "ecuador", "cuba", "cuban", "haiti", "guatemala", "honduras", "nicaragua", "panama",
  ],
  "East Asia": [
    "east asia", "china", "chinese", "beijing", "shanghai", "hong kong", "hongkongers", "macau", "taiwan",
    "taiwanese", "taipei", "japan", "japanese", "tokyo", "south korea", "korean", "seoul", "north korea",
    "pyongyang", "DPRK", "kim jong un", "xinjiang", "uyghur", "tibet", "xi jinping",
  ],
  "Southeast Asia": [
    "southeast asia", "asean", "indonesia", "indonesian", "jakarta", "prabowo", "malaysia", "malaysian",
    "singapore", "thailand", "thai", "bangkok", "vietnam", "vietnamese", "philippines", "philippine",
    "filipino", "manila", "duterte", "marcos", "myanmar", "burma", "cambodia", "cambodian", "laos", "brunei",
    "timor",
  ],
  "South Asia": [
    "south asia", "india", "indian", "indians", "modi", "new delhi", "delhi", "mumbai", "bollywood", "diwali",
    "pakistan", "pakistani", "islamabad", "karachi", "lahore", "bangladesh", "dhaka", "sri lanka",
    "sri lankan", "nepal", "kathmandu", "bhutan", "maldives", "afghanistan", "afghan", "taliban", "kabul",
    "kashmir", "balochistan",
  ],
  "Central Asia": [
    "central asia", "kazakhstan", "astana", "uzbekistan", "tashkent", "kyrgyzstan", "kyrgyz", "tajikistan",
    "turkmenistan", "caucasus", "armenia", "armenian", "azerbaijan", "baku", "tbilisi", "mongolia",
  ],
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordRegex = (words: string[], flags: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.map(escape).join("|")})(?![\\p{L}\\p{N}])`, flags);

/**
 * Whole-word matching (so "US" never matches "bus"). Entries written in
 * capitals (US, EU, UK, ICE, DRC…) are acronyms and match case-sensitively,
 * so ordinary words ("they told us", "on ice") don't count; everything else
 * is case-insensitive.
 */
const isAcronym = (w: string) => /[A-Z]/.test(w) && w === w.toUpperCase();
const REGION_TESTS: Record<string, (text: string) => boolean> = Object.fromEntries(
  Object.entries(WORLD_REGION_MATCH).map(([region, words]) => {
    const acronyms = words.filter(isAcronym);
    const plain = words.filter(w => !isAcronym(w));
    const plainRe = plain.length ? wordRegex(plain, "iu") : null;
    const acroRe = acronyms.length ? wordRegex(acronyms, "u") : null;
    return [region, (text: string) => !!(plainRe?.test(text) || acroRe?.test(text))];
  }),
);

interface RegionText { region?: string; headline?: string; body?: string[] | string }

function haystack(a: RegionText): string {
  const firstBody = Array.isArray(a.body) ? (a.body[0] ?? "") : (a.body ?? "");
  return `${a.region ?? ""} | ${a.headline ?? ""} | ${firstBody}`;
}

/** Named regions a story belongs to (can be more than one, e.g. Nigeria + China). */
export function worldRegionsFor(a: RegionText): string[] {
  const text = haystack(a);
  return Object.keys(REGION_TESTS).filter(region => REGION_TESTS[region](text));
}

export function matchesWorldRegion(a: RegionText, tab: string): boolean {
  if (tab === "All") return true;
  if (tab === "Global") return worldRegionsFor(a).length === 0;
  const test = REGION_TESTS[tab];
  return test ? test(haystack(a)) : false;
}
