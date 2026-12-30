// Puts a decision into the list without ever making two entries for one film.
import { daysBetween } from "./dates.ts";
import type { Decision } from "./decide.ts";
import type { Entry, ReleaseDate, Slot } from "./entry.ts";
import { expectedOtt } from "./ott.ts";
import { closeness } from "./titles.ts";

export type List = Record<string, Entry>;
export const SLOTS: Slot[] = ["theatre", "premiere", "ott"];

const firstDay = (dates: Entry["dates"]) => (dates.theatre ?? dates.premiere ?? dates.ott)?.day;

export function findSame(list: List, d: Pick<Decision, "id" | "kind" | "title" | "season" | "dates">, videoId?: string): Entry | undefined {
  if (list[d.id]) return list[d.id];
  const all = Object.values(list);
  const byVideo = videoId ? all.find((e) => e.videos.includes(videoId)) : undefined;
  if (byVideo) return byVideo;
  // By name only when one of the two was never matched: TMDB's ids settle the rest.
  return all.find((e) => {
    if (!e.id.startsWith("yt:") && !d.id.startsWith("yt:")) return false;
    if (e.kind !== d.kind || (e.season ?? 0) !== (d.season ?? 0) || closeness(e.title, d.title) < 0.95) return false;
    const [a, b] = [firstDay(e.dates), firstDay(d.dates)];
    return !a || !b || Math.abs(daysBetween(a, b)) <= 120;
  });
}

const RANK = { confirmed: 2, "india-unconfirmed": 1, expected: 0 };
// Keeps the better-known date. Between two equally good ones, the newer word wins.
export function betterDate(old: ReleaseDate | undefined, now: ReleaseDate | undefined, today = now?.checkedAt.slice(0, 10) ?? ""): ReleaseDate | undefined {
  if (!old || !now) return now ?? old;
  if (old.source === "manual") return old;
  // A fresh trailer knows more than the database for a month, and always more than a date that had passed when it came out.
  if (old.said && now.source.startsWith("tmdb") && old.status === "confirmed" && old.precision === "day" && (daysBetween(old.said, today) <= 30 || now.day < old.said)) return old;
  const [a, b] = [RANK[old.status] * 2 + Number(old.precision === "day"), RANK[now.status] * 2 + Number(now.precision === "day")];
  if (b < a) return old;
  if (b === a && old.said && now.said && now.said < old.said) return old; // an older teaser
  return now;
}

export function applyDecision(existing: Entry | undefined, d: Decision, videoId: string | undefined, at: string): Entry {
  const history = [...(existing?.history ?? [])];
  const note = (what: string) => { if (history.at(-1)?.what !== what) history.push({ at, what }); };
  const dates: Entry["dates"] = {};
  for (const slot of SLOTS) {
    const chosen = betterDate(existing?.dates[slot], d.dates[slot]);
    if (chosen) dates[slot] = chosen;
  }
  for (const slot of SLOTS) {
    const [before, after] = [existing?.dates[slot]?.day, dates[slot]?.day];
    if (before && after && before !== after) note(`${slot} date moved from ${before} to ${after}`);
  }
  // A film that turns out to be streaming only has no theatre date any more, and the other way round.
  if (d.dates.premiere && !d.dates.theatre && existing?.dates.theatre && existing.dates.theatre.status !== "confirmed") delete dates.theatre, delete dates.ott;
  if (d.dates.theatre && existing?.dates.premiere && existing.dates.premiere.status !== "confirmed") delete dates.premiere;
  // The guess for streaming follows whichever theatre date won.
  if (dates.ott?.status === "expected" && dates.theatre) {
    if (dates.theatre.precision === "month") delete dates.ott;
    else dates.ott = { ...dates.ott, day: expectedOtt(dates.theatre.day, d.language ?? existing?.language) };
  }
  if (!existing) note(videoId ? `added from YouTube video ${videoId}` : "added by hand");
  for (const n of d.notes) if (!history.some((h) => h.what === n)) note(n);

  const hasDate = !!(dates.theatre ?? dates.premiere ?? dates.ott);
  const fresh = d.result === "not a trailer" ? "look" : d.result;
  const state = existing?.state === "watched" ? "watched" : hasDate && (fresh === "look" || fresh === "waiting") ? (existing && existing.state !== "dropped" ? existing.state : "dated") : fresh;
  const matched = d.matched || !existing || existing.id.startsWith("yt:");
  const base = matched ? d : { ...existing!, platforms: [...new Set([...existing!.platforms, ...d.platforms])] };
  const entry: Entry = {
    id: d.matched || !existing ? d.id : existing.id,
    kind: base.kind,
    title: base.title,
    ...(base.season ? { season: base.season } : {}),
    ...((base.language ?? existing?.language) ? { language: (base.language ?? existing?.language)! } : {}),
    genres: base.genres,
    ...(base.minutes ? { minutes: base.minutes } : {}),
    where: d.where !== "unknown" ? d.where : (existing?.where ?? "unknown"),
    platforms: base.platforms.length ? base.platforms : (existing?.platforms ?? []),
    dates,
    ...((d.hint ?? existing?.hint) && !hasDate ? { hint: (d.hint ?? existing?.hint)! } : {}),
    state,
    events: { ...(existing?.events ?? {}) },
    videos: [...new Set([...(existing?.videos ?? []), ...(videoId ? [videoId] : [])])].slice(-20),
    ...(existing?.tickets ? { tickets: existing.tickets } : {}),
    origin: existing?.origin ?? "click",
    ...(d.matched ? { tmdbAt: at } : existing?.tmdbAt ? { tmdbAt: existing.tmdbAt } : {}),
    history: history.slice(-50),
  };
  return entry;
}
