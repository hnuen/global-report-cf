/**
 * Sanctions programs for alert filtering.
 *
 * OFAC, OFSI and EU notices name the program in their titles ("Iran-related
 * Designations", "Counter Narcotics and Counter Terrorism Designations",
 * "Penalty issued for breach of Russia Sanctions"). This module turns that
 * text into program keys so the owner and each subscriber can choose which
 * programs they hear about.
 *
 * Only the Sanctions & OFAC/FinCEN Penalties category is filtered by program.
 * Economics, Regions, OCC and BIS alerts pass through untouched.
 *
 * Pure module: shared by the admin console, the subscribe form (client) and
 * the notifiers (server). No server-only imports.
 */

export interface AlertProgram {
  key: string;
  label: string;
  /** Short hint shown under the switch. */
  hint: string;
}

/** Ordered: this is the order the switches render in. */
export const ALERT_PROGRAMS: AlertProgram[] = [
  { key: "iran",          label: "Iran",                             hint: "Iran-related, IRGC" },
  { key: "russia",        label: "Russia, Ukraine & Belarus",        hint: "Russia-related, Belarus, Crimea" },
  { key: "china",         label: "China & Hong Kong",                hint: "Hong Kong-related, Chinese military companies" },
  { key: "north-korea",   label: "North Korea",                      hint: "DPRK" },
  { key: "venezuela",     label: "Venezuela",                        hint: "Venezuela-related, PdVSA" },
  { key: "cuba",          label: "Cuba",                             hint: "Cuba designations, Cuba regulations" },
  { key: "syria",         label: "Syria",                            hint: "Syria, PAARSS" },
  { key: "terrorism",     label: "Counter terrorism",                hint: "SDGT, FTO, Hizballah, Hamas, Houthis" },
  { key: "narcotics",     label: "Narcotics & criminal organizations", hint: "Counter narcotics, cartels, TCO, illicit drugs" },
  { key: "cyber",         label: "Cyber",                            hint: "Cyber-related, ransomware" },
  { key: "magnitsky",     label: "Human rights & corruption",        hint: "Global Magnitsky" },
  { key: "proliferation", label: "Non-proliferation",                hint: "WMD, ballistic missiles" },
  { key: "other-programs", label: "Other programs",                  hint: "DRC, Sudan, Libya, Burma, ICC, PAIPA and other named programs" },
  { key: "unspecified",   label: "No program named",                 hint: "Most penalty notices, guidance, reports, list updates" },
];

export const ALL_PROGRAM_KEYS: string[] = ALERT_PROGRAMS.map(p => p.key);
export const UNSPECIFIED_PROGRAM = "unspecified";

/** Internal article sections the program filter applies to. */
export const PROGRAM_FILTERED_SECTIONS: ReadonlySet<string> = new Set(["sanctions", "penalties"]);

// Whole-word matching that also works next to hyphens and apostrophes
// ("Iran-related", "Syria's"). \b is ASCII-only, so use Unicode lookarounds.
const B = "(?<![\\p{L}\\p{N}])";
const E = "(?![\\p{L}\\p{N}])";
/** Case-insensitive whole words or phrases. */
const words = (...items: string[]) => new RegExp(`${B}(?:${items.join("|")})${E}`, "iu");
/** Case-sensitive acronyms (DPRK, IRGC, TCO...), so "tco" in prose never matches. */
const acronyms = (...items: string[]) => new RegExp(`${B}(?:${items.join("|")})${E}`, "u");
/** Case-insensitive word starts ("cyber" matches cyber-related, cybercrime). */
const starts = (...items: string[]) => new RegExp(`${B}(?:${items.join("|")})`, "iu");

// Built on first use: the client imports this module only for labels.
let matchers: Record<string, RegExp[]> | null = null;
const buildMatchers = (): Record<string, RegExp[]> => ({
  "iran": [
    words("Iran", "Iranian", "Iranians", "Tehran", "Islamic Revolutionary Guard"),
    acronyms("IRGC", "ITSR", "NIOC"),
  ],
  "russia": [
    words("Russia", "Russian", "Russians", "Russian Federation", "Kremlin", "Moscow", "Ukraine", "Ukrainian",
      "Belarus", "Belarusian", "Crimea", "Donetsk", "Luhansk", "Putin"),
    acronyms("RuHSR"),
  ],
  "china": [
    words("China", "Chinese", "Hong Kong", "Beijing", "Xinjiang", "Uyghur", "Uyghurs"),
    acronyms("PRC", "CMIC", "CCP"),
  ],
  "north-korea": [
    words("North Korea", "North Korean", "North Koreans", "Pyongyang", "Kim Jong Un", "Lazarus Group"),
    acronyms("DPRK"),
  ],
  "venezuela": [
    words("Venezuela", "Venezuelan", "Venezuelans", "Maduro", "Caracas", "PdVSA", "Petroleos de Venezuela"),
  ],
  "cuba": [
    words("Cuba", "Cuban", "Cubans", "Havana"),
    acronyms("CACR"),
  ],
  "syria": [
    words("Syria", "Syrian", "Syrians", "Assad", "Damascus"),
    acronyms("PAARSS"),
  ],
  "terrorism": [
    starts("counter[- ]?terror", "terroris"),
    words("Hizballah", "Hezbollah", "Hamas", "Houthis?", "Ansarallah", "al-Qa['’]?ida", "al-Qaeda", "al-Shabaab", "Taliban",
      "Islamic State", "Extreme Right Wing"),
    acronyms("SDGT", "FTO", "ISIS", "ISIL"),
  ],
  "narcotics": [
    starts("counter[- ]?narcotic", "narcotic", "fentanyl", "cartel"),
    words("illicit drugs?", "drug traffick(?:ing|ers?)", "transnational criminal organi[sz]ations?", "Kingpin", "Tren de Aragua",
      "Sinaloa", "MS-13"),
    acronyms("TCO", "TCOs", "CJNG"),
  ],
  "cyber": [
    starts("cyber", "ransomware", "spyware"),
    words("hackers?", "hacking"),
  ],
  "magnitsky": [
    words("Global Magnitsky", "Magnitsky", "GloMag", "human rights abuses?", "serious human rights", "corrupt", "corruption", "kleptocra(?:cy|ts?)"),
  ],
  "proliferation": [
    starts("non-?proliferat", "proliferat"),
    words("weapons of mass destruction", "ballistic missiles?"),
    acronyms("WMD", "WMDs"),
  ],
  "other-programs": [
    words("Afghanistan", "Afghan", "Balkans", "Western Balkans", "Bosnia", "Republika Srpska", "Serbia", "Kosovo", "Montenegro",
      "North Macedonia", "Burma", "Burmese", "Myanmar", "Central African Republic", "Democratic Republic of the Congo", "Congo",
      "Ethiopia", "Ethiopian", "Iraq", "Iraqi", "Lebanon", "Lebanese", "Libya", "Libyan", "Mali", "Malian", "Nicaragua",
      "Nicaraguan", "Somalia", "Somali", "Sudan", "Sudanese", "South Sudan", "Yemen", "Yemeni", "Zimbabwe",
      "International Criminal Court", "Protecting American Intellectual Property Act", "wrongfully detained", "hostage-taking",
      "election interference", "foreign interference"),
    acronyms("DRC", "ICC", "PAIPA"),
  ],
});

function normalise(text: string): string {
  return text
    .replace(/&#0?39;|&apos;|&#x27;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[‐-―]/g, "-");
}

/** Program keys a piece of text names, in ALERT_PROGRAMS order (never "unspecified"). */
export function programsForText(text: string): string[] {
  const clean = normalise(text);
  const table = matchers ??= buildMatchers();
  return ALERT_PROGRAMS
    .filter(program => (table[program.key] ?? []).some(pattern => pattern.test(clean)))
    .map(program => program.key);
}

/** Program keys an article names, from its headline and opening paragraphs. */
export function programsForArticle(article: { headline?: string; body?: string[] }): string[] {
  const body = (article.body ?? []).join(" ").slice(0, 600);
  return programsForText(`${article.headline ?? ""} ${body}`);
}

/** Keep only known program keys, deduped, in display order. */
export function validatePrograms(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const chosen = new Set(value.filter((item): item is string => typeof item === "string"));
  return ALL_PROGRAM_KEYS.filter(key => chosen.has(key));
}

/** A saved selection: null/empty means every program, so new programs are included automatically. */
export function compactPrograms(value: unknown): string[] | null {
  const programs = validatePrograms(value);
  return programs.length === 0 || programs.length === ALL_PROGRAM_KEYS.length ? null : programs;
}

/**
 * True when the article should reach someone with this program selection.
 * null/empty selection = all programs. Sections other than sanctions and
 * penalties are never filtered by program.
 */
export function articleMatchesPrograms(
  article: { section?: string; headline?: string; body?: string[] },
  programs: string[] | null | undefined,
): boolean {
  if (!programs || programs.length === 0) return true;
  if (!article.section || !PROGRAM_FILTERED_SECTIONS.has(article.section)) return true;
  const named = programsForArticle(article);
  if (named.length === 0) return programs.includes(UNSPECIFIED_PROGRAM);
  return named.some(key => programs.includes(key));
}

/** Human-readable summary of a selection, e.g. "All programs" or "Iran, Cuba". */
export function describePrograms(programs?: string[] | null): string {
  const chosen = validatePrograms(programs ?? []);
  if (chosen.length === 0 || chosen.length === ALL_PROGRAM_KEYS.length) return "All programs";
  const labels = ALERT_PROGRAMS.filter(p => chosen.includes(p.key)).map(p => p.label);
  return labels.length > 3 ? `${labels.slice(0, 3).join(", ")} +${labels.length - 3} more` : labels.join(", ");
}
