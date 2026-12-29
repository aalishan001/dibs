// Keeps an entry's calendar events in step with its dates.
import type { Entry, Slot } from "../core/entry.ts";
import { eventId, eventText, eventTitle, fingerprint } from "../core/events.ts";
import { MAIN } from "../core/import.ts";
import { SLOTS } from "../core/merge.ts";
import { type Cal, CalendarError, type EventInput, type GEvent } from "../google/calendar.ts";
import type { Settings } from "../store/store.ts";

export type Change = { calendarId: string; eventId: string; before: Pick<EventInput, "title" | "day" | "description"> | null };
type Options = { today: string; revive: boolean; changes?: Change[]; saveSettings(s: Settings): Promise<void> };

export async function calendarIdOf(settings: Settings, cal: Cal, save: Options["saveSettings"]): Promise<string> {
  if (!settings.calendarId) {
    settings.calendarId = await cal.makeCalendar();
    await save(settings);
  }
  return settings.calendarId;
}

const written = (e: GEvent) => fingerprint(e.start?.date ?? "", e.summary ?? "", e.description ?? "");
const split = (print: string) => ({ day: print.slice(0, 10), title: print.slice(11, print.lastIndexOf("|")), text: print.slice(print.lastIndexOf("|") + 1) });

export async function writeEvents(entry: Entry, settings: Settings, cal: Cal, o: Options): Promise<void> {
  delete entry.asks;
  const live = entry.state === "dated";

  // Two events may find the calendar missing at the same moment. Only one new one is made.
  let fresh: Promise<string> | undefined;
  const newCalendar = () => (fresh ??= (delete settings.calendarId, calendarIdOf(settings, cal, o.saveSettings)));

  const make = async (slot: Slot, title: string, text: string) => {
    const d = entry.dates[slot]!;
    const input: EventInput = { id: eventId(entry.id, slot), title, day: d.day, description: text, hidden: { dibs: entry.id, type: slot, v: "1" } };
    let calendarId = await calendarIdOf(settings, cal, o.saveSettings);
    let made: GEvent;
    try {
      made = await cal.put(calendarId, input);
    } catch (e) {
      // The whole Dibs calendar was deleted: make a new one and carry on.
      if (!(e instanceof CalendarError) || (e.status !== 404 && e.status !== 410)) throw e;
      calendarId = await newCalendar();
      made = await cal.put(calendarId, input);
    }
    if (made.creator?.email && settings.hint !== made.creator.email) {
      settings.hint = made.creator.email; // helps a silent sign-in pick the right account
      await o.saveSettings(settings);
    }
    entry.events[slot] = { calendarId, eventId: input.id, lastWritten: written(made), ...(made.htmlLink ? { link: made.htmlLink } : {}) };
    o.changes?.push({ calendarId, eventId: input.id, before: null });
  };

  const one = async (slot: Slot) => {
    const d = entry.dates[slot];
    const record = entry.events[slot];
    if (!record) {
      if (d && live && d.day >= o.today) await make(slot, eventTitle(entry, slot, d), eventText(entry, slot, d));
      return;
    }
    const last = split(record.lastWritten);
    if (record.kept && d && d.day === last.day) return;
    if (record.calendarId === MAIN) {
      // An imported event in the main calendar. Moving it needs a wider permission, so only say so.
      if (d && !record.kept && d.day !== last.day) entry.asks = `The date is now ${d.day}, but your own calendar event is on ${last.day}.`;
      return;
    }
    const title = d ? eventTitle(entry, slot, d) : "";
    const text = d ? eventText(entry, slot, d) : "";
    const same = !!d && fingerprint(d.day, title, text) === record.lastWritten;
    if (same && !o.revive) return;

    const now = await cal.get(record.calendarId, record.eventId);
    if (!now) {
      delete entry.events[slot];
      if (o.revive && d && live && d.day >= o.today) await make(slot, title, text);
      else if (d && live) {
        entry.asks = "You deleted this event from your calendar.";
        entry.events[slot] = record;
      }
      return;
    }
    if (now.start?.date !== last.day || (now.summary ?? "") !== last.title) {
      entry.asks = `You changed this event yourself, so Dibs left it alone.${d && d.day !== now.start?.date ? ` The date it knows is ${d.day}.` : ""}`;
      return;
    }
    if (same) return;
    const before = { title: now.summary ?? "", day: now.start?.date ?? "", description: now.description ?? "" };
    if (!d) {
      await cal.remove(record.calendarId, record.eventId);
      delete entry.events[slot];
      o.changes?.push({ calendarId: record.calendarId, eventId: record.eventId, before });
      return;
    }
    // Notes the user added to the description stay: then only the day and title change.
    const ours = !record.kept && split(written(now)).text === last.text;
    const after = await cal.patch(record.calendarId, record.eventId, { day: d.day, ...(record.kept ? {} : { title }), ...(ours ? { description: text } : {}) });
    record.lastWritten = ours ? written(after) : `${d.day}|${record.kept ? last.title : title}|${last.text}`;
    o.changes?.push({ calendarId: record.calendarId, eventId: record.eventId, before });
  };
  // A new calendar must exist before two events are written side by side.
  if (live && !settings.calendarId && SLOTS.some((s) => entry.dates[s] && entry.dates[s]!.day >= o.today)) await calendarIdOf(settings, cal, o.saveSettings);
  const results = await Promise.allSettled(SLOTS.map(one));
  const failed = results.find((r) => r.status === "rejected");
  if (failed) throw (failed as PromiseRejectedResult).reason;
}
