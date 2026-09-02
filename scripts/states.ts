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
   *
   * Absent for the eight states that have no site of their own (see SPECS):
   * those enumerate courses through `cityIndexUrl` instead.
   */
  mapUrl?: string;
  /**
   * Fallback enumeration for states hosted on golftrips.com, which serve no
   * CourseName dropdown and no map page. This page carries a `CourseCity`
   * dropdown; POSTing each city to `${directoryUrl}results.cfm` returns that
   * city's course detail slugs.
   */
  cityIndexUrl?: string;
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

/**
 * The directory CMS is a national network. 42 states get their own domain
 * (verified by probing every state: each serves the same CourseName dropdown
 * and the same /maps/golfmap.cfm marker page). The other eight have no site of
 * their own and live on golftrips.com, which has neither — `domain: null` marks
 * those, and they enumerate via the city index instead.
 *
 * `bbox` is a coordinate sanity guard, not a precise border: the source
 * occasionally emits garbage lat/lng (NH's Lochmere came back in the Pacific),
 * and a slug collision can hand back another state's course entirely. Generous
 * is fine; the point is to catch the wildly wrong.
 */
interface StateSpec {
  name: string;
  /** Own directory domain, or null when hosted on golftrips.com. */
  domain: string | null;
  bbox: BBox;
}

const SPECS: Record<string, StateSpec> = {
  AL: { name: 'Alabama', domain: 'golfalabama.com', bbox: { minLat: 30.1, maxLat: 35.1, minLng: -88.6, maxLng: -84.8 } },
  AK: { name: 'Alaska', domain: 'golfalaska.com', bbox: { minLat: 54.4, maxLat: 71.6, minLng: -170.0, maxLng: -129.0 } },
  AZ: { name: 'Arizona', domain: null, bbox: { minLat: 31.2, maxLat: 37.1, minLng: -115.0, maxLng: -108.9 } },
  AR: { name: 'Arkansas', domain: 'arkansasgolf.com', bbox: { minLat: 32.9, maxLat: 36.6, minLng: -94.7, maxLng: -89.5 } },
  CA: { name: 'California', domain: 'cagolf.com', bbox: { minLat: 32.4, maxLat: 42.1, minLng: -124.6, maxLng: -114.0 } },
  CO: { name: 'Colorado', domain: null, bbox: { minLat: 36.9, maxLat: 41.1, minLng: -109.2, maxLng: -101.9 } },
  CT: { name: 'Connecticut', domain: 'connecticutgolf.com', bbox: { minLat: 40.9, maxLat: 42.2, minLng: -73.8, maxLng: -71.7 } },
  DE: { name: 'Delaware', domain: 'golfdelaware.com', bbox: { minLat: 38.4, maxLat: 39.9, minLng: -75.9, maxLng: -74.9 } },
  FL: { name: 'Florida', domain: null, bbox: { minLat: 24.4, maxLat: 31.1, minLng: -87.8, maxLng: -79.9 } },
  GA: { name: 'Georgia', domain: null, bbox: { minLat: 30.3, maxLat: 35.1, minLng: -85.7, maxLng: -80.7 } },
  HI: { name: 'Hawaii', domain: null, bbox: { minLat: 18.8, maxLat: 22.3, minLng: -160.4, maxLng: -154.7 } },
  ID: { name: 'Idaho', domain: 'idahogolf.com', bbox: { minLat: 41.9, maxLat: 49.1, minLng: -117.35, maxLng: -110.9 } },
  IL: { name: 'Illinois', domain: 'illinoisgolf.com', bbox: { minLat: 36.9, maxLat: 42.6, minLng: -91.6, maxLng: -86.9 } },
  IN: { name: 'Indiana', domain: 'indianagolf.com', bbox: { minLat: 37.7, maxLat: 41.85, minLng: -88.2, maxLng: -84.7 } },
  IA: { name: 'Iowa', domain: 'iowagolf.com', bbox: { minLat: 40.3, maxLat: 43.6, minLng: -96.75, maxLng: -90.0 } },
  KS: { name: 'Kansas', domain: 'kansasgolf.com', bbox: { minLat: 36.9, maxLat: 40.1, minLng: -102.2, maxLng: -94.5 } },
  KY: { name: 'Kentucky', domain: 'kentuckygolf.com', bbox: { minLat: 36.4, maxLat: 39.25, minLng: -89.7, maxLng: -81.9 } },
  LA: { name: 'Louisiana', domain: 'louisianagolf.com', bbox: { minLat: 28.8, maxLat: 33.1, minLng: -94.15, maxLng: -88.7 } },
  ME: { name: 'Maine', domain: 'mainegolf.com', bbox: { minLat: 42.9, maxLat: 47.6, minLng: -71.2, maxLng: -66.8 } },
  MD: { name: 'Maryland', domain: 'marylandgolf.com', bbox: { minLat: 37.8, maxLat: 39.8, minLng: -79.6, maxLng: -74.9 } },
  MA: { name: 'Massachusetts', domain: 'golfmassachusetts.com', bbox: { minLat: 41.1, maxLat: 43.0, minLng: -73.6, maxLng: -69.85 } },
  MI: { name: 'Michigan', domain: 'golfmichigan.com', bbox: { minLat: 41.6, maxLat: 48.4, minLng: -90.6, maxLng: -82.0 } },
  MN: { name: 'Minnesota', domain: 'minnesotagolf.com', bbox: { minLat: 43.4, maxLat: 49.5, minLng: -97.4, maxLng: -89.4 } },
  MS: { name: 'Mississippi', domain: 'golfmississippi.com', bbox: { minLat: 30.1, maxLat: 35.1, minLng: -91.8, maxLng: -88.0 } },
  MO: { name: 'Missouri', domain: 'golfmissouri.com', bbox: { minLat: 35.9, maxLat: 40.7, minLng: -95.9, maxLng: -89.0 } },
  MT: { name: 'Montana', domain: null, bbox: { minLat: 44.3, maxLat: 49.1, minLng: -116.2, maxLng: -103.9 } },
  NE: { name: 'Nebraska', domain: 'golfnebraska.com', bbox: { minLat: 39.9, maxLat: 43.1, minLng: -104.2, maxLng: -95.2 } },
  NV: { name: 'Nevada', domain: 'golfnevada.com', bbox: { minLat: 34.9, maxLat: 42.1, minLng: -120.1, maxLng: -113.9 } },
  NH: { name: 'New Hampshire', domain: 'newhampshiregolf.com', bbox: { minLat: 42.6, maxLat: 45.4, minLng: -72.65, maxLng: -70.6 } },
  NJ: { name: 'New Jersey', domain: 'njgolf.com', bbox: { minLat: 38.8, maxLat: 41.4, minLng: -75.7, maxLng: -73.8 } },
  NM: { name: 'New Mexico', domain: null, bbox: { minLat: 31.2, maxLat: 37.1, minLng: -109.2, maxLng: -102.9 } },
  NY: { name: 'New York', domain: 'nygolf.com', bbox: { minLat: 40.4, maxLat: 45.1, minLng: -79.9, maxLng: -71.8 } },
  NC: { name: 'North Carolina', domain: 'ncgolf.com', bbox: { minLat: 33.7, maxLat: 36.7, minLng: -84.4, maxLng: -75.3 } },
  ND: { name: 'North Dakota', domain: 'northdakotagolf.com', bbox: { minLat: 45.8, maxLat: 49.1, minLng: -104.2, maxLng: -96.4 } },
  OH: { name: 'Ohio', domain: 'ohiogolf.com', bbox: { minLat: 38.3, maxLat: 42.4, minLng: -85.0, maxLng: -80.4 } },
  OK: { name: 'Oklahoma', domain: 'golfoklahoma.com', bbox: { minLat: 33.5, maxLat: 37.1, minLng: -103.1, maxLng: -94.3 } },
  OR: { name: 'Oregon', domain: 'golforegon.com', bbox: { minLat: 41.9, maxLat: 46.4, minLng: -124.7, maxLng: -116.4 } },
  PA: { name: 'Pennsylvania', domain: null, bbox: { minLat: 39.6, maxLat: 42.4, minLng: -80.6, maxLng: -74.6 } },
  RI: { name: 'Rhode Island', domain: 'rhodeislandgolf.com', bbox: { minLat: 41.1, maxLat: 42.1, minLng: -71.95, maxLng: -71.0 } },
  SC: { name: 'South Carolina', domain: 'scgolf.com', bbox: { minLat: 31.9, maxLat: 35.3, minLng: -83.45, maxLng: -78.4 } },
  SD: { name: 'South Dakota', domain: 'southdakotagolf.com', bbox: { minLat: 42.4, maxLat: 46.0, minLng: -104.2, maxLng: -96.3 } },
  TN: { name: 'Tennessee', domain: 'golftennessee.com', bbox: { minLat: 34.9, maxLat: 36.8, minLng: -90.4, maxLng: -81.5 } },
  TX: { name: 'Texas', domain: 'texasgolf.com', bbox: { minLat: 25.7, maxLat: 36.6, minLng: -106.8, maxLng: -93.4 } },
  UT: { name: 'Utah', domain: 'utahgolf.com', bbox: { minLat: 36.9, maxLat: 42.1, minLng: -114.2, maxLng: -108.9 } },
  VT: { name: 'Vermont', domain: 'golfvermont.com', bbox: { minLat: 42.6, maxLat: 45.1, minLng: -73.5, maxLng: -71.4 } },
  VA: { name: 'Virginia', domain: 'golfvirginia.com', bbox: { minLat: 36.4, maxLat: 39.6, minLng: -83.8, maxLng: -75.1 } },
  WA: { name: 'Washington', domain: 'washingtongolf.com', bbox: { minLat: 45.4, maxLat: 49.1, minLng: -125.0, maxLng: -116.8 } },
  WV: { name: 'West Virginia', domain: 'golfwestvirginia.com', bbox: { minLat: 37.1, maxLat: 40.7, minLng: -82.7, maxLng: -77.6 } },
  WI: { name: 'Wisconsin', domain: 'golfwisconsin.com', bbox: { minLat: 42.4, maxLat: 47.4, minLng: -93.0, maxLng: -86.7 } },
  WY: { name: 'Wyoming', domain: 'golfwyoming.com', bbox: { minLat: 40.9, maxLat: 45.1, minLng: -111.2, maxLng: -103.9 } },
};

const GOLFTRIPS = 'https://www.golftrips.com/golfcourses/';

function buildState(code: string, spec: StateSpec): StateConfig {
  const lc = code.toLowerCase();
  const hosted = spec.domain === null;
  return {
    code,
    directoryUrl: hosted ? GOLFTRIPS : `https://www.${spec.domain}/golfcourses/`,
    mapUrl: hosted ? undefined : `https://www.${spec.domain}/maps/golfmap.cfm`,
    cityIndexUrl: hosted ? `${GOLFTRIPS}${spec.name.toLowerCase().replace(/\s+/g, '')}` : undefined,
    sourceLabel: hosted ? 'golftrips' : (spec.domain as string).replace(/\.com$/, ''),
    titleStateNames: [spec.name, code],
    // Resort is required everywhere: nationally these are ordinary public-play
    // courses (Omni Mount Washington, Owl's Nest), and in FL/AZ/HI/SC they are a
    // large share of what a golfer can actually book.
    required: new Set<Access>(['public', 'semi', 'muni', 'resort']),
    bbox: spec.bbox,
    rosterFile: `authoritative_${lc}.tsv`,
    // MA keeps the unsuffixed name: the file predates the per-state convention
    // and is a reviewed artifact, so renaming churns it for nothing.
    failuresFile: code === 'MA' ? 'roster_failures.tsv' : `roster_failures_${lc}.tsv`,
    fallbackFile: `directory_fallback_${lc}.json`,
    // MA is the only state with a town-centroid file and a legacy name/town list.
    // Everywhere else the marker coordinates are used, falling back to the zip
    // centroid from the national data/zips.csv.
    townsFile: code === 'MA' ? path.join('data', 'ma_towns.tsv') : undefined,
    localTsv: code === 'MA' ? 'directory_ma.tsv' : undefined,
  };
}

export const STATES: Record<string, StateConfig> = Object.fromEntries(
  Object.entries(SPECS).map(([code, spec]) => [code, buildState(code, spec)])
);

/** States whose roster has been generated and reviewed — what the build gates on. */
export const ONBOARDED: string[] = ['MA', 'NH', 'RI', 'IL', 'MT'];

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
