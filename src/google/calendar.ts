const API = "https://www.googleapis.com/calendar/v3";

export class CalendarError extends Error {
  status: number;
  reason: string;
  constructor(status: number, reason: string, words = "") {
    super(
      status === 0 ? "Couldn't reach Google Calendar."
      : status === 401 ? "The Google sign-in ended."
      : reason === "accessNotConfigured" ? "Turn on the Google Calendar API in your Google project, wait a minute, and try again."
      : status === 429 || /ratelimit|quota/i.test(reason) ? "Google Calendar is busy. Try again in a minute."
      : `Google Calendar answered ${status}${reason ? ` (${reason})` : ""}.${words && !/^bad request$/i.test(words) ? ` It says: ${words}` : ""}`,
    );
    this.status = status;
    this.reason = reason;
  }
}

export async function call<T>(token: string, method: string, path: string, body?: unknown, patience = 10_000): Promise<T> {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(patience),
  }).catch(() => { throw new CalendarError(0, ""); });
  if (res.status === 204) return undefined as T;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new CalendarError(res.status, String(json?.error?.errors?.[0]?.reason ?? "").slice(0, 80), String(json?.error?.message ?? "").slice(0, 160));
  return json as T;
}

// Before it writes to an address, the browser asks Google if it may, and that takes a trip of its own.
// Asking while TMDB is still answering saves the wait. Nothing comes back but a yes, which holds for an hour.
export async function openCalendar(token: string, calendarId: string): Promise<void> {
  await fetch(`${API}/calendars/${encodeURIComponent(calendarId)}/events`, { method: "HEAD", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(10_000) });
}

// Plain calendar days. UTC is used only to count, so no time zone can shift the day.
export function nextDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

export type GEvent = {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  start?: { date?: string; dateTime?: string; timeZone?: string };
  end?: { date?: string; dateTime?: string; timeZone?: string };
  creator?: { email?: string };
  updated?: string;
  eventType?: string;
  location?: string;
  recurrence?: string[];
  recurringEventId?: string;
  attendees?: { self?: boolean }[];
  attendeesOmitted?: boolean;
  hangoutLink?: string;
  conferenceData?: unknown;
  reminders?: unknown;
  transparency?: string;
  visibility?: string;
  colorId?: string;
  htmlLink?: string;
  extendedProperties?: { private?: Record<string, string> };
};
export type EventInput = { id: string; title: string; day: string; description: string; hidden: Record<string, string> };

export function eventBody(e: EventInput) {
  return {
    id: e.id,
    status: "confirmed",
    summary: e.title,
    description: e.description,
    start: { date: e.day },
    end: { date: nextDay(e.day) },
    transparency: "transparent", // shown as Free
    reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 360 }] }, // 18:00 the evening before
    extendedProperties: { private: e.hidden },
  };
}

export type Cal = {
  makeCalendar(): Promise<string>;
  hasCalendar(id: string): Promise<boolean>;
  get(calendarId: string, id: string): Promise<GEvent | null>; // null if it's gone
  put(calendarId: string, e: EventInput): Promise<GEvent>; // makes it, or brings back a deleted one
  patch(calendarId: string, id: string, change: Partial<Pick<EventInput, "title" | "day" | "description">>): Promise<GEvent>;
  remove(calendarId: string, id: string): Promise<void>;
  all(calendarId: string): Promise<GEvent[]>;
};

const gone = (e: unknown) => e instanceof CalendarError && (e.status === 404 || e.status === 410);

// The token is asked for only when a call is really made. If Google no longer
// accepts it, "forget" drops it and the call is tried once more with a new one.
export function googleCalendar(token: () => Promise<string>, forget: () => Promise<void> = async () => {}): Cal {
  const ask = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    try {
      return await call<T>(await token(), method, path, body);
    } catch (e) {
      if (!(e instanceof CalendarError) || e.status !== 401) throw e;
      await forget();
      return call<T>(await token(), method, path, body);
    }
  };
  const events = (calendarId: string, id = "") => `/calendars/${encodeURIComponent(calendarId)}/events${id ? `/${encodeURIComponent(id)}` : ""}`;
  return {
    // The narrow permission can't list calendars, so the caller has to remember the id.
    makeCalendar: async () => (await ask<{ id: string }>("POST", "/calendars", { summary: "Dibs", timeZone: "Asia/Kolkata" })).id,
    hasCalendar: async (id) => ask("GET", `/calendars/${encodeURIComponent(id)}`).then(() => true, (e) => { if (gone(e)) return false; throw e; }),
    async get(calendarId, id) {
      try {
        const e = await ask<GEvent>("GET", events(calendarId, id));
        return e.status === "cancelled" ? null : e;
      } catch (e) {
        if (gone(e)) return null;
        throw e;
      }
    },
    async put(calendarId, e) {
      const body = eventBody(e);
      try {
        return await ask<GEvent>("POST", events(calendarId), body);
      } catch (error) {
        // 409: the id was used before, here or in an event the user has deleted.
        if (!(error instanceof CalendarError) || error.status !== 409) throw error;
        return ask<GEvent>("PUT", events(calendarId, e.id), body);
      }
    },
    patch: async (calendarId, id, c) =>
      ask<GEvent>("PATCH", events(calendarId, id), {
        ...(c.title ? { summary: c.title } : {}),
        ...(c.description ? { description: c.description } : {}),
        ...(c.day ? { start: { date: c.day }, end: { date: nextDay(c.day) } } : {}),
      }),
    remove: async (calendarId, id) => ask<void>("DELETE", events(calendarId, id)).catch((e) => { if (!gone(e)) throw e; }),
    async all(calendarId) {
      const found: GEvent[] = [];
      let page = "";
      do {
        const r = await ask<{ items?: GEvent[]; nextPageToken?: string }>("GET", `${events(calendarId)}?maxResults=2500${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`);
        found.push(...(r.items ?? []));
        page = r.nextPageToken ?? "";
      } while (page && found.length < 10_000);
      return found;
    },
  };
}
