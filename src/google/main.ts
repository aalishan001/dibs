// The user's own calendar. Only an import and "Move my event" come here, each
// with a permission asked for at that moment and never stored.
import { again } from "../core/again.ts";
import { call, CalendarError, type GEvent } from "./calendar.ts";

export const READ = "https://www.googleapis.com/auth/calendar.events.owned.readonly";
export const WRITE = "https://www.googleapis.com/auth/calendar.events.owned";

export type Main = {
  list(from: string, to: string): Promise<GEvent[]>;
  get(id: string): Promise<GEvent | null>;
  patch(id: string, change: Record<string, unknown>): Promise<GEvent>;
};

// "waiting" is told whenever Google is busy and a call has to be tried again.
export function mainCalendar(token: string, waiting?: () => void): Main {
  const ask = <T>(method: string, path: string, body?: unknown) => again(() => call<T>(token, method, path, body, 30_000), waiting);
  const events = "/calendars/primary/events";
  return {
    async list(from, to) {
      const found: GEvent[] = [];
      let page = "";
      do {
        const q = new URLSearchParams({ timeMin: from, timeMax: to, maxResults: "1000", ...(page ? { pageToken: page } : {}) });
        const r = await ask<{ items?: GEvent[]; nextPageToken?: string }>("GET", `${events}?${q}`);
        found.push(...(r.items ?? []));
        page = r.nextPageToken ?? "";
      } while (page);
      return found;
    },
    async get(id) {
      try {
        const e = await ask<GEvent>("GET", `${events}/${encodeURIComponent(id)}`);
        return e.status === "cancelled" ? null : e;
      } catch (e) {
        if (e instanceof CalendarError && (e.status === 404 || e.status === 410)) return null;
        throw e;
      }
    },
    patch: (id, change) => ask<GEvent>("PATCH", `${events}/${encodeURIComponent(id)}?sendUpdates=none`, change),
  };
}
