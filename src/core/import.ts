// Finds films and series among ordinary calendar events. Pure code: it reads, and never writes.
import notFilms from "../data/not-films.json" with { type: "json" };
import type { GEvent } from "../google/calendar.ts";
import { daysBetween, indianDay } from "./dates.ts";
import { type Decision, decide } from "./decide.ts";
import type { Candidate, Entry, Slot, Work } from "./entry.ts";
import { fingerprint, sayDay } from "./events.ts";
import type { Lookup } from "./match.ts";
import { applyDecision, findSame, type List } from "./merge.ts";
import { closeness, findPlatform, readSeason } from "./titles.ts";

export const MAIN = "primary"; // the name Google gives the user's own calendar
export type Found = {
  event: GEvent;
  kind: "ticket" | "typed";
  day: string;
  name: string;
  season?: number;
  likely: boolean; // looks enough like a film to look up without being asked
};
export type Row = { found: Found; work?: Work; season?: number; slot: Slot; sure: boolean; why: string };

const word = (list: string[]) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}])`, "iu");
const NOT_FILM = word(notFilms);
const TAIL = /(?:^|[\s:,-]+)(?:movie|film|web series|series|show|release[sd]?|releasing|release date|trailer|teaser|in (?:cinemas|theat(?:re|er)s)|theat(?:re|er)s?|ott|streaming|premieres?|on|2d|3d|4dx|imax|hindi|tamil|telugu|malayalam|kannada|english)$/i;

function clean(summary: string): string {
  let name = summary.slice(0, 200).replace(/^\s*(?:movie|film|series)\s*[:-]\s*/i, "").replace(/[([{][^)\]}]*[)\]}]/g, " ");
  name = readSeason(name).rest;
  for (let i = 0; i < 6; i++) {
    const shorter = name.trim().replace(/[\s:,.-]+$/, "").replace(TAIL, "").trim();
    // "Movie" alone could be the whole title, so never strip a name down to nothing.
    if (!shorter || shorter === name) break;
    name = shorter;
  }
  const last = /[\s:,-]+(\S+(?: \S+)?)$/.exec(name);
  if (last && findPlatform(last[1]!)) name = name.slice(0, last.index);
  return name.replace(/\s+/g, " ").trim();
}

// Null for everything that isn't ours: it is not shown, not sent anywhere, and not touched.
export function readEvent(e: GEvent): Found | null {
  if (e.status === "cancelled" || !e.summary || !e.start) return null;
  if (e.recurrence?.length || e.recurringEventId) return null;
  if (e.attendeesOmitted || e.attendees?.some((a) => !a.self) || e.hangoutLink || e.conferenceData) return null;
  const day = e.start.date ?? (e.start.dateTime ? indianDay(e.start.dateTime) : "");
  if (!day) return null;
  const { season } = readSeason(e.summary);
  const name = clean(e.summary);
  if (!/[\p{L}\p{N}]/u.test(name)) return null;
  const base = { event: e, day, name, ...(season ? { season } : {}) };
  if (e.eventType === "fromGmail") return /^\s*movie\s*:/i.test(e.summary) ? { ...base, kind: "ticket", likely: true } : null;
  if (e.eventType && e.eventType !== "default") return null;
  const hours = e.start.dateTime && e.end?.dateTime ? (Date.parse(e.end.dateTime) - Date.parse(e.start.dateTime)) / 3_600_000 : 0;
  if ((e.start.date && e.end?.date && daysBetween(e.start.date, e.end.date) > 1) || hours > 5) return null; // a trip or a long booking
  return { ...base, kind: "typed", likely: hours <= 1 && !e.description && !e.location && name.split(" ").length <= 8 && !NOT_FILM.test(e.summary) };
}

type Known = { slot: Slot; day: string; what: string; season?: number };
function knownDays(w: Work, season?: number): Known[] {
  if (w.kind === "series") return w.seasons.filter((s) => s.day && (!season || s.n === season)).map((s) => ({ slot: "premiere", day: s.day!, what: `season ${s.n}`, season: s.n }));
  const all: [Slot, string | undefined, string][] = [["theatre", w.india.theatre, "the India release"], [w.india.theatre ? "ott" : "premiere", w.india.digital, "the streaming date in India"], ["theatre", w.world, "the worldwide release"], ["theatre", w.us.theatre, "the US release"]];
  return all.filter((k) => k[1]).map(([slot, day, what]) => ({ slot, day: day!, what }));
}

// A name alone is never enough, because plenty of ordinary words are also films.
// Only the same name within 14 days of a known release date is ticked by itself.
export async function matchEvent(found: Found, api: Lookup): Promise<Row> {
  const all = await api.search(found.name, found.season ? "series" : "any");
  const s = (c: Candidate) => Math.max(closeness(found.name, c.title), closeness(found.name, c.original));
  const far = (c: Candidate) => (c.kind === "series" ? 200 : c.day ? Math.abs(daysBetween(c.day, found.day)) : 5000);
  const ranked = all.filter((c) => s(c) >= 0.75).sort((a, b) => Number(s(b) >= 0.9) - Number(s(a) >= 0.9) || far(a) - far(b));
  const none: Row = { found, slot: "theatre", sure: false, why: "No film or series with this name" };
  const rows: (Row & { gap: number })[] = [];
  for (const c of ranked.slice(0, 2)) {
    const work = await api.details(c);
    const near = knownDays(work, found.season).map((k) => ({ ...k, gap: Math.abs(daysBetween(k.day, found.day)) })).sort((a, b) => a.gap - b.gap)[0];
    const same = s(c) >= 0.9;
    const sure = same && !!near && near.gap <= 14;
    const how = same ? "Same name" : "Similar name";
    const when = !near ? "but no known release date" : near.gap === 0 ? `on ${near.what}` : near.gap <= 14 ? `${near.gap} ${near.gap === 1 ? "day" : "days"} from ${near.what}, ${sayDay(near.day)}` : `but ${near.what} is ${sayDay(near.day)}`;
    const season = found.season ?? near?.season;
    rows.push({ found, work, ...(season ? { season } : {}), slot: found.kind === "ticket" ? "theatre" : near?.slot ?? (work.kind === "series" ? "premiere" : "theatre"), sure, why: `${how}, ${when}`, gap: near?.gap ?? 9999 });
  }
  const good = rows.filter((r) => r.sure);
  if (good.length > 1) return { ...good[0]!, sure: false, why: `${good[0]!.why}. Another one fits too: ${good[1]!.work!.title}` };
  return good[0] ?? rows.sort((a, b) => a.gap - b.gap)[0] ?? none;
}

// Adds one matched event to the list. A typed date and a later ticket for the same film become one entry.
export function addToList(list: List, row: Row, now: number): Entry {
  const { found, work } = row;
  if (!work) throw new Error("no film chosen");
  const at = new Date(now).toISOString();
  const today = indianDay(now);
  const season = found.season ?? row.season;
  const d: Decision = decide({ id: "", title: found.name, channel: "", description: "", published: at }, { names: [found.name], indian: work.indian, ...(season ? { season } : {}) }, { how: "certain", work }, now, {});
  const day = d.dates[row.slot]?.day;
  // No known date, or one that has nothing to do with this event: then the event itself is the best word.
  if (!day || (found.kind === "typed" && Math.abs(daysBetween(day, found.day)) > 14)) {
    if (found.kind === "typed" || !d.dates.theatre) d.dates = { ...(row.slot === "ott" && d.dates.theatre ? { theatre: d.dates.theatre } : {}), [row.slot]: { day: found.day, precision: "day", status: "confirmed", source: "calendar", checkedAt: at } };
    d.where = row.slot === "theatre" ? "theatre" : row.slot === "premiere" ? "streaming" : d.where;
    d.result = Object.values(d.dates).some((x) => x.day >= today) ? "dated" : "out";
  }
  const old = findSame(list, d);
  const e = applyDecision(old && structuredClone(old), d, undefined, at);
  if (!old) {
    e.origin = "import";
    e.history = e.history.filter((h) => h.what !== "added by hand");
  }
  e.history.push({ at, what: found.kind === "ticket" ? `ticket for ${found.day} in your calendar` : `your own calendar event on ${found.day}` });
  if (found.kind === "ticket") e.tickets = [...new Set([...(e.tickets ?? []), found.event.id])].slice(-50);
  if (found.kind === "ticket" && found.day < today) e.state = "watched";
  const slot: Slot = found.kind === "ticket" ? "theatre" : row.slot;
  // A ticket's day is when the user went, not the release, so the two are never compared.
  if (!e.events[slot]) e.events[slot] = { calendarId: MAIN, eventId: found.event.id, lastWritten: fingerprint(found.day, found.event.summary ?? "", ""), ...(found.event.htmlLink ? { link: found.event.htmlLink } : {}), ...(found.kind === "ticket" ? { kept: true as const } : {}) };
  if (old && old.id !== e.id) delete list[old.id];
  list[e.id] = e;
  return e;
}

// The same event on another day. A timed event keeps its time.
export function movedTo(e: GEvent, day: string): Pick<GEvent, "start" | "end"> {
  const shift = (t: NonNullable<GEvent["start"]>, by: number) => {
    const old = (t.date ?? t.dateTime ?? "").slice(0, 10);
    const [y, m, d] = old.split("-").map(Number) as [number, number, number];
    const next = new Date(Date.UTC(y, m - 1, d + by)).toISOString().slice(0, 10);
    return t.date ? { date: next } : { ...t, dateTime: next + t.dateTime!.slice(10) };
  };
  const by = daysBetween((e.start?.date ?? e.start?.dateTime ?? "").slice(0, 10), day);
  return { start: shift(e.start!, by), end: shift(e.end!, by) };
}
