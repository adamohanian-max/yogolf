/**
 * Per-state configuration for the roster → fallback → audit pipeline.
 *
 * The roster tooling (build_authoritative.ts → build_directory_seed.ts →
 * audit_coverage.ts) used to be MA-only, with the directory URL, the town-name
 * guard, the output filenames and the "which access types must we ship" set all
 * hardcoded. Everything state-specific now lives here so a new state is a config
 * entry plus a reviewed roster TSV, not a forked script.
 *
 * The source sites for MA and NH are the same CMS (same CourseName dropdown,
 * same MYMAP.placeMarker payload, same expired TLS chain), so one parser serves
 * both; only the URL, the state token in addresses/titles, and the coordinate
 * sanity box differ.
 */
import fs from 'fs';
import path from 'path';

export type Access = 'public' | 'semi' | 'muni' | 'private' | 'resort' | 'military';

export interface BBox {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export interface StateConfig {
  /** Two-letter uppercase code, as stored on Course.state. */
  code: string;
  /** Directory index URL; detail pages hang off it as `${directoryUrl}${ref}/`. */
  directoryUrl: string;
  /**
   * Whole-state map page. One request, one MYMAP.placeMarker per course, each
   * carrying the course's CANONICAL detail-page ref — a slug, or a numeric id
   * when the slug is taken by another state's course in the network's shared
   * namespace. Without it those courses are unreachable by slug guessing.
   */
  mapUrl: string;
  /** Value written to the roster's `source` column for scraped rows. */
  sourceLabel: string;
  /**
   * Accepted spellings of the state in a detail page's
   * `<title>Name - Golf in Town, XX</title>`. The CMS switched from the full
   * state name to the abbreviation, so both are listed.
   */
  titleStateNames: string[];
  /** Access types that must appear in the catalog (drives fallbacks + the gate). */
  required: Set<Access>;
  /** Coordinate sanity box — the source occasionally emits garbage lat/lng. */
  bbox: BBox;
  /** Roster TSV (reviewed, checked in). */
  rosterFile: string;
  /** Dropdown names that resolved to no detail page (checked in, triaged by hand). */
  failuresFile: string;
  /** Generated fallback seed file. */
  fallbackFile: string;
  /** Optional town-centroid TSV, used to geocode roster rows with no coordinates. */
  townsFile?: string;
  /** Optional legacy name/town list unioned into the roster. */
  localTsv?: string;
}

export const STATES: Record<string, StateConfig> = {
  MA: {
    code: 'MA',
    directoryUrl: 'https://www.golfmassachusetts.com/golfcourses/',
    mapUrl: 'https://www.golfmassachusetts.com/maps/golfmap.cfm',
    sourceLabel: 'golfmassachusetts',
    titleStateNames: ['Massachusetts', 'MA'],
    required: new Set<Access>(['public', 'semi', 'muni']),
    bbox: { minLat: 41.1, maxLat: 43.0, minLng: -73.6, maxLng: -69.85 },
    rosterFile: 'authoritative_ma.tsv',
    // Historical name, kept: audit_coverage.ts and the checked-in file predate
    // the per-state suffix. Renaming would churn a reviewed artifact for nothing.
    failuresFile: 'roster_failures.tsv',
    fallbackFile: 'directory_fallback_ma.json',
    townsFile: path.join('data', 'ma_towns.tsv'),
    localTsv: 'directory_ma.tsv',
  },
  NH: {
    code: 'NH',
    directoryUrl: 'https://www.newhampshiregolf.com/golfcourses/',
    mapUrl: 'https://www.newhampshiregolf.com/maps/golfmap.cfm',
    sourceLabel: 'newhampshiregolf',
    titleStateNames: ['New Hampshire', 'NH'],
    // NH resorts (Omni Mount Washington, Owl's Nest, Jack O'Lantern, Crotched
    // Mountain, Hales Location, Atkinson) sell public tee times, so unlike MA
    // the resort tier is required coverage here. The NH directory has no
    // "Municipal" type — town courses (Derryfield, Beaver Meadow, Pease) come
    // through as Public — but muni stays in the set for classify()'s name rule.
    required: new Set<Access>(['public', 'semi', 'muni', 'resort']),
    bbox: { minLat: 42.6, maxLat: 45.4, minLng: -72.65, maxLng: -70.6 },
    rosterFile: 'authoritative_nh.tsv',
    failuresFile: 'roster_failures_nh.tsv',
    fallbackFile: 'directory_fallback_nh.json',
    // No nh_towns.tsv: every NH detail page carries real marker coordinates, and
    // build_directory_seed falls back to the zip centroid from the national
    // data/zips.csv when it doesn't.
  },
};

export function getState(code: string): StateConfig {
  const cfg = STATES[code.toUpperCase()];
  if (!cfg) throw new Error(`unknown state "${code}" — add it to scripts/states.ts (have: ${Object.keys(STATES).join(', ')})`);
  return cfg;
}

/** True when (lat,lng) is inside the state's sanity box. */
export function inBBox(b: BBox, lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= b.minLat &&
    lat <= b.maxLat &&
    lng >= b.minLng &&
    lng <= b.maxLng
  );
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/**
 * Decode the two layers of escaping the directory CMS applies.
 *
 * Dropdown option values are HTML-entity encoded (`Amesbury&#x20;Golf&#x20;&amp;…`)
 * and the JS map-marker payload uses JS hex escapes (`"Amesbury\x20Golf\x20\x26…"`,
 * `"Semi\x2DPrivate"`). Decoding only `&amp;` — which is all the original MA-only
 * parser did — leaves literal `x20` fragments in the name key and every detail
 * page fails to match.
 */
export function unescapeSiteText(s: string): string {
  return s
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)))
    .replace(/&([a-zA-Z]+);/g, (m, n) => NAMED_ENTITIES[n.toLowerCase()] ?? m);
}

/** Normalized name key for cross-source dedup. Mirrored in the pipeline scripts. */
export function nameKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/\b(golf|club|course|country|the|at|links|cc|gc|municipal|of)\b/g, '')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

export interface Exclusions {
  junkPatterns: string[];
  duplicateIds: string[];
  privateClubs: string[];
  closed: ({ name: string; reason?: string } | string)[];
  knownGap: ({ name: string; reason?: string } | string)[];
}

/**
 * Merge every `data/seed/_exclude_*.json`.
 *
 * `_exclude_ma.json` is global despite its filename (see its own `_comment`):
 * junkPatterns / duplicateIds / privateClubs apply to all states. Additional
 * per-state files carry that state's members-only clubs and reasoned
 * `closed` / `knownGap` exemptions without touching the shared file.
 */
export function loadExclusions(seedDir: string): Exclusions {
  const merged: Exclusions = {
    junkPatterns: [],
    duplicateIds: [],
    privateClubs: [],
    closed: [],
    knownGap: [],
  };
  const files = fs
    .readdirSync(seedDir)
    .filter((f) => f.startsWith('_exclude_') && f.endsWith('.json'))
    .sort();
  for (const f of files) {
    const cfg = JSON.parse(fs.readFileSync(path.join(seedDir, f), 'utf8')) as Partial<Exclusions>;
    for (const k of Object.keys(merged) as (keyof Exclusions)[]) {
      const v = cfg[k];
      if (Array.isArray(v)) (merged[k] as unknown[]).push(...v);
    }
  }
  return merged;
}
