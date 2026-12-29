const API = "https://www.googleapis.com/calendar/v3";

export class CalendarError extends Error {
  status: number;
  constructor(status: number, reason: string) {
    super(`Google Calendar answered ${status}${reason ? ` (${reason})` : ""}`);
    this.status = status;
  }
}

export async function call<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 204) return undefined as T;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new CalendarError(res.status, String(json?.error?.errors?.[0]?.reason ?? "").slice(0, 80));
  return json as T;
}

// Plain calendar days. UTC is used only to count, so no time zone can shift the day.
export function nextDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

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

// The narrow permission can't list calendars, so the id has to be remembered.
export async function ensureCalendar(token: string, knownId?: string): Promise<{ id: string; made: boolean }> {
  if (knownId) {
    try {
      await call(token, "GET", `/calendars/${encodeURIComponent(knownId)}`);
      return { id: knownId, made: false };
    } catch (e) {
      if (!(e instanceof CalendarError) || (e.status !== 404 && e.status !== 410)) throw e;
    }
  }
  const made = await call<{ id: string }>(token, "POST", "/calendars", { summary: "Dibs", timeZone: "Asia/Kolkata" });
  return { id: made.id, made: true };
}
