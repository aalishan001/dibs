import { again } from "../core/again.ts";
import type { Candidate, Work } from "../core/entry.ts";
import type { Lookup } from "../core/match.ts";

const API = "https://api.themoviedb.org/3";

export class TmdbError extends Error {
  status: number;
  constructor(status: number) {
    super(status === 401 ? "TMDB didn't accept the key. Check it in Settings." : status === 429 ? "TMDB is busy. Try again in a minute." : status === 0 ? "Couldn't reach TMDB." : `TMDB answered ${status}.`);
    this.status = status;
  }
}

async function get(key: string, path: string, query: Record<string, string>): Promise<any> {
  const ask = () =>
    fetch(`${API}${path}?${new URLSearchParams(query)}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) })
      .catch(() => { throw new TmdbError(0); });
  let res = await ask();
  if (res.status === 429) {
    // Told to slow down: wait as long as asked, up to 5 seconds, and try once more.
    await new Promise((r) => setTimeout(r, Math.min(5, Number(res.headers.get("retry-after")) || 1) * 1000));
    res = await ask();
  }
  if (!res.ok) throw new TmdbError(res.status);
  return res.json();
}

// Opens the connection, which takes longer than a search. No key and no name is sent.
export const openTmdb = () => fetch(`${API}/configuration`, { credentials: "omit", signal: AbortSignal.timeout(8000) });

const text = (v: unknown, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
// TMDB writes a day as midnight UTC. Keep the day, drop the rest.
const dayOf = (v: unknown) => (/^\d{4}-\d{2}-\d{2}/.test(text(v)) ? text(v).slice(0, 10) : undefined);
const INDIAN = new Set(["hi", "ta", "te", "ml", "kn", "bn", "mr", "pa", "gu", "or", "as", "bho"]);

type Kind = Parameters<Lookup["search"]>[1];
const SEARCH: Record<Kind, string> = { any: "/search/multi", series: "/search/tv", movie: "/search/movie" };

export function readCandidates(json: any, kind: Kind): Candidate[] {
  return list(json?.results)
    .filter((r) => kind !== "any" || r.media_type === "movie" || r.media_type === "tv")
    .slice(0, 20)
    .map((r) => {
      const tv = kind === "series" || r.media_type === "tv";
      const day = dayOf(tv ? r.first_air_date : r.release_date);
      return {
        kind: tv ? ("series" as const) : ("movie" as const),
        tmdbId: Number(r.id),
        title: text(tv ? r.name : r.title),
        original: text(tv ? r.original_name : r.original_title),
        language: text(r.original_language, 5),
        ...(day ? { day } : {}),
      };
    });
}

export function readWork(m: any, kind: Work["kind"]): Work {
  const releases = (country: string, types: number[]) =>
    list(list(m.release_dates?.results).find((r) => r.iso_3166_1 === country)?.release_dates)
      .filter((r) => types.includes(Number(r.type)))
      .sort((a, b) => types.indexOf(Number(a.type)) - types.indexOf(Number(b.type)) || text(a.release_date).localeCompare(text(b.release_date)))
      .map((r) => dayOf(r.release_date))[0];
  // 3 is theatres, 2 a limited theatre run, 4 digital.
  const country = (code: string) => {
    const theatre = releases(code, [3, 2]);
    const digital = releases(code, [4]);
    return { ...(theatre ? { theatre } : {}), ...(digital ? { digital } : {}) };
  };
  const language = text(m.original_language, 5);
  const world = dayOf(kind === "movie" ? m.release_date : m.first_air_date);
  const minutes = Number(m.runtime ?? list(m.episode_run_time)[0]) || 0;
  return {
    kind,
    tmdbId: Number(m.id),
    title: text(kind === "movie" ? m.title : m.name),
    original: text(kind === "movie" ? m.original_title : m.original_name),
    language,
    indian: INDIAN.has(language) || list(m.origin_country).includes("IN"),
    genres: list(m.genres).map((g) => text(g?.name, 40)).filter(Boolean).slice(0, 6),
    ...(minutes ? { minutes } : {}),
    ...(world ? { world } : {}),
    india: kind === "movie" ? country("IN") : {},
    us: kind === "movie" ? country("US") : {},
    platforms: list(m["watch/providers"]?.results?.IN?.flatrate).map((p) => text(p?.provider_name, 40)).filter(Boolean).slice(0, 8),
    trailers: list(m.videos?.results).filter((v) => v?.site === "YouTube").map((v) => text(v.key, 20)),
    seasons: list(m.seasons).filter((s) => Number(s?.season_number) > 0).map((s) => {
      const day = dayOf(s.air_date);
      return { n: Number(s.season_number), ...(day ? { day } : {}) };
    }),
  };
}

type Ask = (path: string, query: Record<string, string>) => Promise<any>;
const LANGUAGES = "en,hi,ta,te,ml,kn,bn,mr,pa,gu,null";

async function getWork(ask: Ask, kind: Work["kind"], id: number): Promise<Work> {
  const extra = kind === "movie" ? "release_dates,videos,watch/providers" : "videos,watch/providers";
  return readWork(await ask(`/${kind === "movie" ? "movie" : "tv"}/${id}`, { append_to_response: extra, include_video_language: LANGUAGES }), kind);
}

// A long job is patient: it waits and tries again when TMDB is slow or busy.
export function tmdb(key: string, patient = false): Lookup {
  const ask: Ask = (path, query) => (patient ? again(() => get(key, path, query)) : get(key, path, query));
  return {
    search: async (name, kind, year) => readCandidates(await ask(SEARCH[kind], { query: name.slice(0, 120), include_adult: "false", ...(year ? { year: String(year) } : {}) }), kind),
    details: (c) => getWork(ask, c.kind, c.tmdbId),
  };
}
