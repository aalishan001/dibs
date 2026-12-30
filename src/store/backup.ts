import type { Entry, Slot } from "../core/entry.ts";
import { fingerprint } from "../core/events.ts";
import type { List } from "../core/merge.ts";
import type { GEvent } from "../google/calendar.ts";
import { VERSION } from "./store.ts";

// The keys and the account hint are left out. The calendar's id is kept,
// because after a reinstall there is no other way to find it again.
export function toBackup(list: List, calendarId: string | undefined, at: string): string {
  return JSON.stringify({ app: "dibs", version: VERSION, at, ...(calendarId ? { calendarId } : {}), list }, null, 1);
}

const KINDS = ["movie", "series"];
const STATES = ["waiting", "dated", "look", "out", "watched", "dropped"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : undefined);
const strs = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.slice(0, max)).slice(0, 50) : []);

// A file can hold anything, so every field is checked and copied one by one.
export function readEntry(raw: any): Entry | null {
  const id = str(raw?.id, 60);
  if (!id || !/^(movie:\d+|tv:\d+:s\d+|yt:[\w-]{1,40})$/.test(id) || !KINDS.includes(raw.kind) || !STATES.includes(raw.state) || !str(raw.title, 300)) return null;
  const e: Entry = {
    id, kind: raw.kind, title: str(raw.title, 300)!, genres: strs(raw.genres, 40), platforms: strs(raw.platforms, 40), videos: strs(raw.videos, 20),
    where: ["theatre", "streaming", "both"].includes(raw.where) ? raw.where : "unknown",
    dates: {}, events: {}, state: raw.state,
    origin: ["import", "manual"].includes(raw.origin) ? raw.origin : "click",
    history: (Array.isArray(raw.history) ? raw.history : []).slice(-50).map((h: any) => ({ at: str(h?.at, 30) ?? "", what: str(h?.what, 300) ?? "" })),
  };
  if (Number.isInteger(raw.season) && raw.season > 0) e.season = raw.season;
  if (Number.isInteger(raw.minutes) && raw.minutes > 0) e.minutes = raw.minutes;
  for (const k of ["language", "hint", "asks", "tmdbAt"] as const) { const v = str(raw[k], 300); if (v) e[k] = v; }
  const tickets = strs(raw.tickets, 1024);
  if (tickets.length) e.tickets = tickets;
  for (const slot of ["theatre", "ott", "premiere"] as Slot[]) {
    const d = raw.dates?.[slot];
    if (d && DAY.test(d.day) && !Number.isNaN(Date.parse(d.day))) {
      e.dates[slot] = {
        day: d.day, precision: d.precision === "month" ? "month" : "day",
        status: ["confirmed", "expected"].includes(d.status) ? d.status : "india-unconfirmed",
        source: ["tmdb-in", "tmdb-other", "description", "estimate", "manual", "calendar"].includes(d.source) ? d.source : "manual",
        checkedAt: str(d.checkedAt, 30) ?? "", ...(DAY.test(d.said ?? "") ? { said: d.said } : {}),
      };
    }
    const r = raw.events?.[slot];
    if (r && str(r.calendarId, 200) && str(r.eventId, 1024) && str(r.lastWritten, 600)) e.events[slot] = { calendarId: r.calendarId.slice(0, 200), eventId: r.eventId.slice(0, 1024), lastWritten: r.lastWritten.slice(0, 600), ...(str(r.link, 500)?.startsWith("https://www.google.com/calendar/") ? { link: r.link } : {}), ...(r.kept === true ? { kept: true as const } : {}) };
  }
  return e;
}

export function fromBackup(text: string): { list: List; calendarId?: string; skipped: number } {
  let raw: any;
  try { raw = JSON.parse(text); } catch { throw new Error("That file isn't a Dibs backup."); }
  if (raw?.app !== "dibs" || typeof raw.list !== "object" || !raw.list) throw new Error("That file isn't a Dibs backup.");
  if (raw.version > VERSION) throw new Error("That backup comes from a newer Dibs. Update Dibs first.");
  const all = Object.values(raw.list);
  const good = all.map(readEntry).filter((e): e is Entry => !!e);
  const calendarId = str(raw.calendarId, 200);
  return { list: Object.fromEntries(good.map((e) => [e.id, e])), skipped: all.length - good.length, ...(calendarId ? { calendarId } : {}) };
}

export function toCsv(list: List): string {
  // A leading = + - @ would run as a formula in a spreadsheet, so it gets a quote in front.
  const cell = (v: unknown) => { const s = String(v ?? ""); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
  const rows = Object.values(list).map((e) => [e.title, e.kind, e.season, e.language, e.state, e.where, e.platforms.join("; "), e.dates.theatre?.day, e.dates.premiere?.day, e.dates.ott?.day, e.dates.ott?.status, e.hint, e.videos[0] ? `https://www.youtube.com/watch?v=${e.videos[0]}` : ""]);
  return [["Title", "Kind", "Season", "Language", "State", "Where", "Platforms", "Theatre date", "Premiere date", "OTT date", "OTT date is", "Hint", "Trailer"], ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
}

// Rebuilds dated entries from the hidden fields in the Dibs calendar.
export function fromEvents(events: GEvent[], calendarId: string, at: string): List {
  const list: List = {};
  for (const g of events) {
    const id = g.extendedProperties?.private?.dibs;
    const slot = g.extendedProperties?.private?.type as Slot;
    const day = g.start?.date;
    if (!id || !day || !["theatre", "ott", "premiere"].includes(slot)) continue;
    const season = /:s(\d+)$/.exec(id)?.[1];
    const summary = g.summary ?? "";
    const name = summary.split(" · ")[0]!.replace(season ? new RegExp(` S${season}$`) : /$^/, "");
    const e = (list[id] ??= readEntry({ id, kind: id.startsWith("tv:") ? "series" : "movie", title: name || "Untitled", state: "dated", where: slot === "premiere" ? "streaming" : "theatre", season: season ? Number(season) : undefined, history: [{ at, what: "rebuilt from the Dibs calendar" }] })!);
    if (!e) { delete list[id]; continue; }
    const month = /\(date not final\)$/.test(summary);
    const expected = /\(expected\)$/.test(summary);
    const unsure = /\(India date not confirmed\)$/.test(summary);
    e.dates[slot] = { day, precision: month ? "month" : "day", status: expected ? "expected" : unsure ? "india-unconfirmed" : "confirmed", source: expected ? "estimate" : "calendar", checkedAt: at };
    e.events[slot] = { calendarId, eventId: g.id, lastWritten: fingerprint(day, summary, g.description ?? ""), ...(g.htmlLink ? { link: g.htmlLink } : {}) };
    const video = /youtube\.com\/watch\?v=([\w-]{11})/.exec(g.description ?? "")?.[1];
    if (video && !e.videos.includes(video)) e.videos.push(video);
  }
  return list;
}
