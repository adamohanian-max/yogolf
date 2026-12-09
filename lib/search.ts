import { coursesInBox } from './db';
import { haversineMiles, boundingBox } from './distance';
import { getAdapter } from './adapters';
import { cacheGet, cacheSet } from './cache';
import type { AdapterResult, Course, CourseResult, SearchCriteria, TeeTimeSlot } from './types';
import { effectivePrice, representativePrice } from './types';

const ADAPTER_TIMEOUT_MS = 9000;
const CACHE_TTL_MS = 120_000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  // The timer must be cleared when the adapter wins the race. Left pending it
  // keeps the event loop alive for the full timeout — with a 60-course × 7-date
  // fan-out that is ~420 stray timers per search.
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    p,
    new Promise<never>((_, rej) => {
      timer = setTimeout(() => rej(new Error('adapter timeout')), ms);
    }),
  ]).finally(() => clearTimeout(timer)) as Promise<T>;
}

/**
 * Cap concurrent provider requests, globally and per provider.
 *
 * The fan-out is 60 courses × up to 7 dates fired in one tick. The catalog is
 * heavily skewed toward a handful of platforms (chronogolf alone is ~73% of
 * courses today), so without a per-provider cap a single dense-metro search
 * aims ~300 simultaneous requests at one origin — which is how you get rate
 * limited or blocked outright.
 */
const MAX_INFLIGHT = 24;
const MAX_INFLIGHT_PER_PROVIDER = 6;

class Semaphore {
  private active = 0;
  private queue: (() => void)[] = [];
  constructor(private readonly limit: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((r) => this.queue.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

const globalGate = new Semaphore(MAX_INFLIGHT);
const providerGates = new Map<string, Semaphore>();
function providerGate(provider: string): Semaphore {
  let g = providerGates.get(provider);
  if (!g) providerGates.set(provider, (g = new Semaphore(MAX_INFLIGHT_PER_PROVIDER)));
  return g;
}

/**
 * Demo control: `?mockMode=fail` on the page simulates every booking site
 * failing, so the class demo can show what this version does in an outage
 * (the same switch exists on the AWS version). Like the AWS demo it skips the
 * cache and calls a provider that errors; nothing is cached.
 */
export interface ResolveOptions {
  mockFail?: boolean;
}

async function fetchCourseDate(
  course: Course,
  date: string,
  players: number,
  holes: 9 | 18 | 0,
  opts: ResolveOptions = {}
): Promise<AdapterResult> {
  if (opts.mockFail) throw new Error('simulated provider outage (mockMode=fail)');
  const key = `tt:${course.id}:${date}:${players}:${holes}`;
  const hit = cacheGet<AdapterResult>(key);
  if (hit !== undefined) return hit;
  const adapter = getAdapter(course.provider);
  const result = await globalGate.run(() =>
    providerGate(course.provider).run(() =>
      withTimeout(adapter.fetchTeeTimes(course, { date, players, holes }), ADAPTER_TIMEOUT_MS)
    )
  );
  cacheSet(key, result, CACHE_TTL_MS);
  return result;
}

export function coursesForCriteria(c: SearchCriteria): { course: Course; distanceMiles: number }[] {
  const box = boundingBox(c.lat, c.lng, c.radiusMiles);
  return coursesInBox(box.minLat, box.maxLat, box.minLng, box.maxLng)
    .map((course) => ({
      course,
      distanceMiles: haversineMiles(c.lat, c.lng, course.lat, course.lng),
    }))
    .filter((x) => x.distanceMiles <= c.radiusMiles)
    .sort((a, b) => a.distanceMiles - b.distanceMiles);
}

function inTimeRange(iso: string, start: string, end: string): boolean {
  const hm = iso.slice(11, 16);
  return hm >= start && hm <= end;
}

export function filterSlots(slots: TeeTimeSlot[], c: SearchCriteria): TeeTimeSlot[] {
  return slots
    .filter((s) => s.spots >= c.players)
    .filter((s) => c.holes === 0 || s.holes === c.holes || s.holes === 0)
    .filter((s) => inTimeRange(s.time, c.timeStart, c.timeEnd))
    .filter((s) => {
      if (c.maxPrice == null) return true;
      const p = effectivePrice(s, c.ride);
      return p == null || p <= c.maxPrice; // price for the selected ride mode
    })
    .sort((a, b) => a.time.localeCompare(b.time));
}

function courseBase(entry: { course: Course; distanceMiles: number }) {
  const { course, distanceMiles } = entry;
  return {
    course: {
      id: course.id,
      name: course.name,
      town: course.town,
      state: course.state,
      lat: course.lat,
      lng: course.lng,
      website: course.website,
      booking_url: course.booking_url,
      google_rating: course.google_rating,
      google_reviews: course.google_reviews,
      score: course.score,
      holes_total: course.holes_total,
      provider: course.provider,
    },
    distanceMiles: Math.round(distanceMiles * 10) / 10,
    driveMinutes: null as number | null, // filled in by the API route from the OSRM batch
  };
}

/**
 * A course listed without a live tee-time lookup — same shape as a fallback
 * (booking link, no slots). Used for courses beyond the live-fetch budget so a
 * wide-radius search still surfaces every course in range, not just the nearest
 * batch we can afford to hit providers for.
 */
export function listCourse(entry: { course: Course; distanceMiles: number }): CourseResult {
  return { ...courseBase(entry), slots: [], unavailable: true };
}

/** Fetch one course across all requested dates, merge + filter slots. */
export async function resolveCourse(
  entry: { course: Course; distanceMiles: number },
  c: SearchCriteria,
  opts: ResolveOptions = {}
): Promise<CourseResult> {
  const { course } = entry;
  const base = courseBase(entry);

  if (course.provider === 'fallback') {
    return { ...base, slots: [], unavailable: true };
  }

  try {
    const results = await Promise.all(
      c.dates.map((d) => fetchCourseDate(course, d, c.players, c.holes, opts))
    );
    const slots: TeeTimeSlot[] = [];
    let sawLive = false;
    for (const r of results) {
      if (Array.isArray(r)) {
        sawLive = true;
        slots.push(...r);
      }
    }
    if (!sawLive) return { ...base, slots: [], unavailable: true };
    return { ...base, slots: filterSlots(slots, c), unavailable: false };
  } catch (e) {
    return { ...base, slots: [], unavailable: true, error: String(e) };
  }
}

export function sortResults(
  results: CourseResult[],
  sort: SearchCriteria['sort'],
  ride: SearchCriteria['ride'] = 'any'
): CourseResult[] {
  // Representative (median 18-hole) price, not the absolute cheapest slot — see
  // representativePrice in lib/types (mirrors the client sort in app/page.tsx).
  const cheapest = (r: CourseResult) => representativePrice(r.slots, ride);
  const copy = [...results];
  switch (sort) {
    case 'nearest':
      return copy.sort((a, b) => a.distanceMiles - b.distanceMiles);
    case 'drive':
      return copy.sort((a, b) => (a.driveMinutes ?? Infinity) - (b.driveMinutes ?? Infinity));
    case 'price_asc':
      return copy.sort((a, b) => cheapest(a) - cheapest(b));
    case 'price_desc':
      return copy.sort((a, b) => {
        const pa = cheapest(a);
        const pb = cheapest(b);
        if (pa === Infinity && pb === Infinity) return 0;
        if (pa === Infinity) return 1;
        if (pb === Infinity) return -1;
        return pb - pa;
      });
  }
}
