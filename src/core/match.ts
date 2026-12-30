// Finds which film or series a video is about. The lookups are passed in, so
// this file never touches the network and can be tested with made-up answers.
import noise from "../data/noise-words.json" with { type: "json" };
import { addDays, daysBetween } from "./dates.ts";
import type { Candidate, Work } from "./entry.ts";
import { closeness, type Parsed } from "./titles.ts";

export type Lookup = {
  search(name: string, kind: "any" | "series" | "movie", year?: number): Promise<Candidate[]>; // a year only with "movie"
  details(c: Candidate): Promise<Work>;
};
export type Match = { how: "certain" | "close" | "unsure" | "none"; work?: Work };

const CLOSE = 0.9;
const PAGE = 20; // TMDB gives 20 results at a time, so a full page means there are more
const INDIAN = new Set(Object.values(noise.languages).filter((l) => !["en", "ko", "ja"].includes(l)));
const score = (name: string, c: Pick<Candidate, "title" | "original">) => Math.max(closeness(name, c.title), closeness(name, c.original));
// "Name - Second Half | Trailer" comes apart into two names that belong together.
const scoreAll = (name: string, names: string[], c: Candidate) => (names.length > 1 && score(`${names[0]} ${names[1]}`, c) >= 0.95 ? 1 : score(name, c));

// A trailer comes out from about a year and a half before the release to two months after.
const near = (day: string | undefined, published: string) => {
  if (!day || !published) return !day;
  const gap = daysBetween(published, day);
  return gap >= -60 && gap <= 550;
};

// What else is known about the video: the clear day it names, and whether it came out in the last 30 days.
export type Clues = { said?: string; recent?: boolean };

export async function findWork(videoId: string, published: string, parsed: Parsed, api: Lookup, clues: Clues = {}): Promise<Match> {
  const [name, second] = parsed.names;
  if (!name) return { how: "none" };
  // A returning series started years ago, so only its season can say if the time fits.
  const fits = (c: Candidate) => c.kind === "series" || near(c.day, published);
  const rank = (name: string, found: Candidate[]) => found.map((c) => ({ c, s: scoreAll(name, parsed.names, c) })).filter((r) => r.s >= 0.6).sort((a, b) => b.s - a.s);

  // At most two searches and two detail calls, to stay inside the budget.
  const found = await api.search(name, parsed.season ? "series" : "any");
  let ranked = rank(name, found);
  if (!ranked.some((r) => r.s >= CLOSE && fits(r.c))) {
    const known = ranked.some((r) => r.s >= CLOSE);
    if (!parsed.season && (known || found.length >= PAGE)) {
      // A common name: the new film is lost among the old ones, so ask for its year only.
      const from = Number(published.slice(0, 4));
      const year = Number(clues.said?.slice(0, 4)) || (parsed.year && parsed.year >= from ? parsed.year : published ? Number(addDays(published, 90).slice(0, 4)) : 0);
      const more = year ? rank(name, await api.search(name, "movie", year)) : [];
      ranked = [...more, ...ranked.filter((r) => !more.some((m) => m.c.kind === r.c.kind && m.c.tmdbId === r.c.tmdbId))];
    } else if (second && !known) ranked = rank(second, await api.search(second, parsed.season ? "series" : "any"));
  }
  // A title in Bengali script is not about a film in Korean with the same name.
  if (parsed.native) {
    const same = ranked.filter((r) => r.c.language === parsed.native);
    ranked = same.some((r) => r.s >= CLOSE && fits(r.c)) ? same : ranked.filter((r) => INDIAN.has(r.c.language));
  }
  if (!ranked.length) return { how: "none" };

  const order = [...ranked].sort((a, b) => Number(b.s >= CLOSE) - Number(a.s >= CLOSE) || Number(fits(b.c)) - Number(fits(a.c)) || b.s - a.s);
  const works: { work: Work; s: number; ok: boolean }[] = [];
  for (const { c, s } of order.slice(0, 2)) {
    // The second one is only worth asking about if it could be the right one.
    if (works.length && !(s >= CLOSE && fits(c))) break;
    const work = await api.details(c);
    if (work.trailers.includes(videoId)) return { how: "certain", work };
    works.push({ work, s, ok: s >= CLOSE && inTime(work, parsed, published) && !elsewhere(work) });
  }
  const good = works.filter((w) => w.ok);
  const crowd = order.filter((r) => r.s >= CLOSE && fits(r.c)).length;
  // The same name and the same day: that settles it.
  const exact = clues.said ? good.filter((w) => days(w.work).includes(clues.said!)) : [];
  if (exact.length === 1) return { how: "close", work: exact[0]!.work };
  if (good.length === 1 && crowd <= 2) return { how: "close", work: good[0]!.work };
  if (good.length > 1 || crowd > 2) return { how: "unsure" };
  // Something similar that comes out around the same time might be it, or might not.
  return order.some((r) => r.s >= 0.75 && r.s < CLOSE && r.c.day && near(r.c.day, published)) ? { how: "unsure" } : { how: "none" };

  // A new video names a day months away from every day TMDB has: another film with the same name.
  function elsewhere(work: Work): boolean {
    const { said, recent } = clues;
    return !!said && !!recent && work.kind === "movie" && days(work).length > 0 && days(work).every((d) => Math.abs(daysBetween(d, said)) > 120);
  }
}
const days = (w: Work) => [w.india.theatre, w.india.digital, w.world, w.us.theatre].filter((d): d is string => !!d);

function inTime(work: Work, parsed: Parsed, published: string): boolean {
  if (work.kind === "movie") {
    const known = [work.india.theatre, work.india.digital, work.world].filter((d): d is string => !!d);
    return known.length ? known.some((d) => near(d, published)) : true;
  }
  const n = parsed.season;
  if (n) {
    const season = work.seasons.find((s) => s.n === n);
    if (season) return near(season.day, published);
    return n === Math.max(0, ...work.seasons.map((s) => s.n)) + 1; // announced, not listed yet
  }
  return work.seasons.some((s) => s.day && near(s.day, published)) || (!work.world && !work.seasons.some((s) => s.day));
}

// The season a video is about, when its title doesn't say.
export function seasonFor(work: Work, parsed: Parsed, published: string): number {
  if (parsed.season) return parsed.season;
  const coming = work.seasons.filter((s) => s.day && near(s.day, published)).sort((a, b) => a.day!.localeCompare(b.day!));
  return coming[0]?.n ?? Math.max(1, ...work.seasons.map((s) => s.n));
}
