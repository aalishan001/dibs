// Stand-ins for Google Calendar, the film database and the browser's storage.
import type { Candidate, Work } from "../src/core/entry.ts";
import type { Lookup } from "../src/core/match.ts";
import { closeness } from "../src/core/titles.ts";
import { type Cal, CalendarError, eventBody, type GEvent, nextDay } from "../src/google/calendar.ts";
import type { Main } from "../src/google/main.ts";
import type { Data, Store } from "../src/store/store.ts";

export const film = (w: Partial<Work> & Pick<Work, "tmdbId" | "title">): Work => ({
  kind: "movie", original: w.title, language: "hi", indian: true, genres: [], india: {}, us: {}, platforms: [], trailers: [], seasons: [], ...w,
});

export function fakeLookup(db: Work[]) {
  const state = { calls: 0, down: undefined as Error | undefined };
  const api: Lookup & { state: typeof state } = {
    state,
    async search(name, kind) {
      state.calls++;
      if (state.down) throw state.down;
      return db.filter((w) => (kind === "any" || w.kind === "series") && closeness(name, w.title) >= 0.4).map((w): Candidate => {
        const day = w.india.theatre ?? w.world;
        return { kind: w.kind, tmdbId: w.tmdbId, title: w.title, original: w.original, language: w.language, ...(day ? { day } : {}) };
      });
    },
    async details(c) {
      state.calls++;
      if (state.down) throw state.down;
      const found = db.find((w) => w.tmdbId === c.tmdbId);
      if (!found) throw new Error("no such film");
      return structuredClone(found);
    },
  };
  return api;
}

// Behaves like Google: a used id is refused, a deleted event stays as "cancelled".
export function fakeCalendar() {
  const state = { calls: 0, made: 0, down: undefined as Error | undefined, calendars: new Map<string, Map<string, GEvent>>() };
  const enter = (calendarId: string) => {
    state.calls++;
    if (state.down) throw state.down;
    const c = state.calendars.get(calendarId);
    if (!c) throw new CalendarError(404, "notFound");
    return c;
  };
  const cal: Cal & { state: typeof state; events(): GEvent[] } = {
    state,
    events: () => [...state.calendars.values()].flatMap((c) => [...c.values()]).filter((e) => e.status !== "cancelled"),
    async makeCalendar() {
      state.calls++;
      if (state.down) throw state.down;
      const id = `calendar-${++state.made}`;
      state.calendars.set(id, new Map());
      return id;
    },
    async hasCalendar(id) { state.calls++; if (state.down) throw state.down; return state.calendars.has(id); },
    async get(c, id) { if (!state.down && !state.calendars.has(c)) { state.calls++; return null; } const e = enter(c).get(id); return e && e.status !== "cancelled" ? structuredClone(e) : null; },
    async put(c, input) {
      const events = enter(c);
      if (events.has(input.id)) state.calls++; // refused with 409, then written over
      const e: GEvent = structuredClone(eventBody(input));
      events.set(input.id, e);
      return structuredClone(e);
    },
    async patch(c, id, change) {
      const e = enter(c).get(id);
      if (!e || e.status === "cancelled") throw new CalendarError(404, "notFound");
      if (change.title) e.summary = change.title;
      if (change.description) e.description = change.description;
      if (change.day) { e.start = { date: change.day }; e.end = { date: nextDay(change.day) }; }
      return structuredClone(e);
    },
    async remove(c, id) { if (!state.down && !state.calendars.has(c)) { state.calls++; return; } const e = enter(c).get(id); if (e) e.status = "cancelled"; },
    async all(c) { return [...enter(c).values()].filter((e) => e.status !== "cancelled").map((e) => structuredClone(e)); },
  };
  return cal;
}

export function fakeStore(): Store & { data: Data } {
  const data: Data = { settings: {}, list: {}, pending: [], imports: [] };
  return {
    data,
    load: async () => structuredClone(data),
    save: async (part) => void Object.assign(data, structuredClone(part)),
  };
}

// The user's own calendar. "replaces" picks which of the two ways Google might treat hidden fields.
export function fakeMain(events: GEvent[], replaces = false) {
  const all = new Map(events.map((e) => [e.id, structuredClone({ status: "confirmed", updated: "2026-12-01T00:00:00Z", eventType: "default", ...e })]));
  const state = { all, patches: 0, failAfter: Infinity, refuse: new Set<string>(), beforePatch: () => {} };
  const main: Main & { state: typeof state } = {
    state,
    list: async () => [...all.values()].map((e) => structuredClone(e)),
    get: async (id) => (all.has(id) ? structuredClone(all.get(id)!) : null),
    async patch(id, change: any) {
      state.beforePatch();
      if (++state.patches > state.failAfter) throw new CalendarError(0, "");
      if (state.refuse.has(id)) throw new CalendarError(403, "forbiddenForNonOrganizer");
      const e: any = all.get(id);
      // Google's guide says hidden fields are allowed here. The real one refused them.
      if (e.eventType === "fromGmail") throw new CalendarError(400, "badRequest", "Bad Request");
      const { extendedProperties, ...rest } = change;
      Object.assign(e, rest);
      if (extendedProperties) {
        const hidden = { ...(replaces ? {} : e.extendedProperties?.private), ...extendedProperties.private };
        for (const k of Object.keys(hidden)) if (hidden[k] === null) delete hidden[k];
        e.extendedProperties = { private: hidden };
      }
      e.updated = `2026-12-29T00:00:${String(state.patches).padStart(2, "0")}Z`;
      return structuredClone(e);
    },
  };
  return main;
}
