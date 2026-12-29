// What the list page can do to one title.
import { indianDay, realDay } from "../core/dates.ts";
import { decide } from "../core/decide.ts";
import type { Candidate, Entry, Slot } from "../core/entry.ts";
import { MAIN } from "../core/import.ts";
import { applyDecision } from "../core/merge.ts";
import { expectedOtt } from "../core/ott.ts";
import type { Deps } from "./click.ts";
import { writeEvents } from "./write.ts";

export type Action =
  | { do: "date"; id: string; slot: Slot; day: string }
  | { do: "watched" | "unwatch" | "drop" | "restore" | "remove" | "accept"; id: string }
  | { do: "match"; id: string; to: Candidate; season?: number };

export async function act(a: Action, deps: Deps): Promise<string> {
  const { list, settings } = await deps.store.load();
  const old = list[a.id];
  if (!old) return "That title is no longer in your list.";
  const today = indianDay(deps.now());
  const at = new Date(deps.now()).toISOString();
  let e: Entry = structuredClone(old);
  const note = (what: string) => e.history.push({ at, what });
  let done = "Saved.";

  if (a.do === "date") {
    const [y, m, d] = a.day.split("-").map(Number) as [number, number, number];
    if (!realDay(y, m, d)) return "That isn't a real date.";
    e.dates[a.slot] = { day: a.day, precision: "day", status: "confirmed", source: "manual", checkedAt: at };
    if (a.slot === "theatre") {
      e.where = "theatre";
      if (!e.dates.ott || e.dates.ott.status === "expected") e.dates.ott = { day: expectedOtt(a.day, e.language), precision: "day", status: "expected", source: "estimate", checkedAt: at };
    }
    if (a.slot === "premiere") e.where = "streaming";
    delete e.hint;
    e.state = Object.values(e.dates).some((x) => x.day >= today) ? "dated" : "out";
    note(`${a.slot} date set to ${a.day} by hand`);
  } else if (a.do === "watched" || a.do === "drop") {
    e.state = a.do === "watched" ? "watched" : "dropped";
    note(a.do === "watched" ? "marked watched" : "dropped");
    // Events still to come go away. Past ones stay as a record.
    for (const [slot, r] of Object.entries(e.events) as [Slot, NonNullable<Entry["events"][Slot]>][]) {
      if (r.calendarId === settings.calendarId && r.lastWritten.slice(0, 10) >= today) {
        await deps.cal.remove(r.calendarId, r.eventId);
        delete e.events[slot];
      }
    }
    list[e.id] = e;
    await deps.store.save({ list });
    return a.do === "watched" ? "Marked watched." : "Dropped.";
  } else if (a.do === "unwatch" || a.do === "restore") {
    const days = Object.values(e.dates).map((d) => d.day);
    e.state = !days.length ? "waiting" : days.some((d) => d >= today) ? "dated" : "out";
    note("back on the list");
  } else if (a.do === "remove") {
    for (const r of Object.values(e.events)) if (r.calendarId === settings.calendarId) await deps.cal.remove(r.calendarId, r.eventId);
    delete list[e.id];
    await deps.store.save({ list });
    return "Removed.";
  } else if (a.do === "accept") {
    let guess = "";
    // The user moved an event: take its date as the right one, or let go of a deleted one.
    for (const [slot, r] of Object.entries(e.events) as [Slot, NonNullable<Entry["events"][Slot]>][]) {
      if (r.calendarId === MAIN) {
        const day = r.lastWritten.slice(0, 10); // our everyday permission can't look, but this is what it said
        if (!r.kept && day !== e.dates[slot]?.day) e.dates[slot] = { day, precision: "day", status: "confirmed", source: "manual", checkedAt: at };
        continue;
      }
      const now = await deps.cal.get(r.calendarId, r.eventId);
      if (!now) { delete e.events[slot]; delete e.dates[slot]; continue; }
      const day = now.start?.date;
      if (day && slot === "theatre" && day !== e.dates.theatre?.day) guess = expectedOtt(day, e.language);
      if (day && day !== e.dates[slot]?.day) e.dates[slot] = { day, precision: "day", status: "confirmed", source: "manual", checkedAt: at };
      r.lastWritten = `${day ?? r.lastWritten.slice(0, 10)}|${now.summary ?? ""}|${r.lastWritten.slice(r.lastWritten.lastIndexOf("|") + 1)}`;
      r.kept = true;
    }
    // The guess for streaming follows the theatre date, unless the user changed that one too.
    const ott = e.events.ott;
    if (guess && e.dates.ott?.status === "expected" && ott) {
      await deps.cal.patch(ott.calendarId, ott.eventId, { day: guess });
      e.dates.ott = { ...e.dates.ott, day: guess };
      ott.lastWritten = guess + ott.lastWritten.slice(10);
      delete ott.kept;
    }
    delete e.asks;
    if (!Object.keys(e.dates).length) e.state = "waiting";
    note("kept as it is in the calendar");
    list[e.id] = e;
    await deps.store.save({ list });
    return "Kept your version.";
  } else if (a.do === "match") {
    const work = await deps.lookup.details(a.to);
    // The old match was wrong, so its dates and events go too, except a date set by hand.
    for (const r of Object.values(e.events)) if (r.calendarId === settings.calendarId) await deps.cal.remove(r.calendarId, r.eventId);
    const kept = Object.fromEntries(Object.entries(e.dates).filter(([, d]) => d.source === "manual" || (d.source === "description" && d.status === "confirmed")));
    const season = a.season ?? e.season;
    const d = decide({ id: e.videos.at(-1) ?? "", title: e.title, channel: "", description: "", published: at }, { names: [e.title], indian: work.indian, ...(season ? { season } : {}) }, { how: "certain", work }, deps.now(), {});
    const twin = d.id !== e.id ? list[d.id] : undefined;
    e = applyDecision({ ...(twin ?? e), id: d.id, dates: { ...(twin?.dates ?? {}), ...kept }, events: twin?.events ?? {}, state: "look", videos: [...new Set([...(twin?.videos ?? []), ...e.videos])] }, d, undefined, at);
    e.history.push({ at, what: `match changed by hand from ${old.title} (${old.id})` });
    delete list[old.id];
    done = `Matched to ${work.title}.`;
  }
  await writeEvents(e, settings, deps.cal, { today, revive: a.do === "restore" || a.do === "date", saveSettings: (s) => deps.store.save({ settings: s }) });
  list[e.id] = e;
  await deps.store.save({ list });
  return e.asks ?? done;
}
