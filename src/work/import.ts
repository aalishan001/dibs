// Writes an import, and takes it back. The backup is saved before the first change.
import { indianDay } from "../core/dates.ts";
import type { Entry, Slot } from "../core/entry.ts";
import { eventText, sayDay } from "../core/events.ts";
import { addToList, MAIN, movedTo, type Row } from "../core/import.ts";
import type { List } from "../core/merge.ts";
import type { GEvent } from "../google/calendar.ts";
import type { Main } from "../google/main.ts";
import type { ImportRun, Store } from "../store/store.ts";

const START = "--- Dibs ---";
const END = "--- end of Dibs ---";
const withBlock = (old: string, text: string) => `${old}${old ? "\n\n" : ""}${START}\n${text}\n${END}`;
const withoutBlock = (text: string) => {
  const a = text.indexOf(START);
  const b = text.indexOf(END, a);
  return a < 0 || b < 0 ? text : (text.slice(0, a).replace(/\n{1,2}$/, "") + text.slice(b + END.length));
};

// Everything about an event that an import must leave exactly as it was.
const SAME = ["summary", "start", "end", "location", "reminders", "attendees", "recurrence", "transparency", "visibility", "colorId", "status", "eventType"] as const;
const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sorted(x)])) : v);
const equal = (a: unknown, b: unknown) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
export const changedFields = (before: GEvent, after: GEvent) => SAME.filter((k) => !equal(before[k], after[k]));

async function each<T>(items: T[], work: (item: T) => Promise<void>, atOnce = 4) {
  const queue = [...items];
  await Promise.all(Array.from({ length: atOnce }, async () => { for (let i; (i = queue.shift()) !== undefined; ) await work(i); }));
}

export type Applied = { done: number; titles: number; skipped: string[]; wrong: string[] };

export async function applyImport(rows: Row[], main: Main, store: Store, now: number, progress: (n: number) => void = () => {}): Promise<Applied> {
  const out: Applied = { done: 0, titles: 0, skipped: [], wrong: [] };
  const data = await store.load();
  const chosen = rows.filter((r) => r.work).sort((a, b) => a.found.day.localeCompare(b.found.day));

  // Fresh, complete copies of every event that is about to change.
  const copies = new Map<string, GEvent>();
  await each(chosen, async ({ found }) => {
    const e = await main.get(found.event.id);
    if (!e) out.skipped.push(`${found.name}: the event is gone`);
    else if (e.updated !== found.event.updated) out.skipped.push(`${found.name}: the event changed while you were looking. Run the import again for it`);
    else copies.set(e.id, e);
  });
  const ready = chosen.filter((r) => copies.has(r.found.event.id));
  const run: ImportRun = { at: new Date(now).toISOString(), events: [...copies.values()], entries: {} };
  const preview = structuredClone(data.list);
  const entries = new Map(ready.map((r) => [r.found.event.id, addToList(preview, r, now)]));
  for (const e of entries.values()) run.entries[e.id] = data.list[e.id] ?? null;
  await store.save({ imports: [...data.imports, run] });

  const written = new Set<string>();
  let stopped: unknown;
  await each(ready, async (r) => {
    if (stopped) return;
    const before = copies.get(r.found.event.id)!;
    const entry = entries.get(before.id)!;
    const hidden = { ...before.extendedProperties?.private, dibs: entry.id, type: r.found.kind === "ticket" ? "ticket" : r.slot, v: "1" };
    // Google doesn't let anyone change the text of an event that Gmail made.
    const text = r.found.kind === "typed" && entry.dates[r.slot] ? { description: withBlock(before.description ?? "", eventText(entry, r.slot, entry.dates[r.slot]!)) } : {};
    try {
      const after = await main.patch(before.id, { ...text, extendedProperties: { private: hidden } });
      written.add(before.id);
      const wrong = changedFields(before, after);
      if (wrong.length) out.wrong.push(`${r.found.name}: ${wrong.join(", ")} changed`);
      progress(++out.done);
    } catch (e) {
      stopped = e;
    }
  });

  // The list gets exactly the ones whose event was written.
  const { list } = await store.load();
  const ids = new Set<string>();
  for (const r of ready) if (written.has(r.found.event.id)) ids.add(addToList(list, r, now).id);
  out.titles = ids.size;
  await store.save({ list });
  if (stopped) out.skipped.push(`${stopped instanceof Error ? stopped.message : "Something went wrong."} ${ready.length - written.size} events were not changed. Run the import again for them`);
  return out;
}

export async function undoImport(main: Main, store: Store): Promise<{ restored: number; notes: string[] }> {
  const { imports, list } = await store.load();
  const run = imports.at(-1);
  if (!run) return { restored: 0, notes: ["There is no import to undo."] };
  const notes: string[] = [];
  let restored = 0;
  await each(run.events, async (before) => {
    const now = await main.get(before.id);
    if (!now) return void notes.push(`${before.summary}: you deleted this event since, so it stays deleted`);
    if (!now.extendedProperties?.private?.dibs) return; // never written, or undone already
    // Cuts out only what Dibs added, so notes written since then survive.
    const text = withoutBlock(now.description ?? "");
    // Google doesn't say if hidden fields are merged or replaced. This is right either way.
    const hidden = { dibs: null, type: null, v: null, ...before.extendedProperties?.private };
    const after = await main.patch(before.id, { ...(text !== (now.description ?? "") ? { description: text } : {}), extendedProperties: { private: hidden } });
    if ((after.description ?? "") !== (before.description ?? "")) notes.push(`${before.summary}: kept the text you changed since`);
    restored++;
  });
  const ours = new Set(run.events.map((e) => e.id));
  for (const [id, before] of Object.entries(run.entries)) {
    const e = list[id];
    if (!e) continue;
    for (const [slot, r] of Object.entries(e.events)) if (r.calendarId === MAIN && ours.has(r.eventId)) delete e.events[slot as Slot];
    if (!before && e.origin === "import" && !Object.keys(e.events).length && !e.videos.length) delete list[id];
    else if (before && e.state === "watched" && before.state !== "watched") e.state = before.state;
  }
  await store.save({ list, imports: imports.slice(0, -1) });
  return { restored, notes };
}

// Compares everything that was not chosen with how it was before.
export function untouched(before: GEvent[], after: GEvent[], chosen: Set<string>): { same: number; changed: string[] } {
  const now = new Map(after.map((e) => [e.id, e]));
  const others = before.filter((e) => !chosen.has(e.id));
  const changed = others.filter((e) => { const n = now.get(e.id); return !n || n.updated !== e.updated || changedFields(e, n).length > 0 || !equal(e.description, n.description); });
  return { same: others.length - changed.length, changed: changed.map((e) => e.summary ?? "(no title)") };
}

// The button in the list, for an imported event whose film moved.
export async function moveOwn(list: List, id: string, main: Main, now: number): Promise<string> {
  const e: Entry | undefined = list[id];
  const found = e && (Object.entries(e.events) as [Slot, NonNullable<Entry["events"][Slot]>][]).find(([slot, r]) => r.calendarId === MAIN && !r.kept && e.dates[slot] && e.dates[slot]!.day !== r.lastWritten.slice(0, 10));
  if (!e || !found) return "Nothing to move.";
  const [slot, record] = found;
  const day = e.dates[slot]!.day;
  const event = await main.get(record.eventId);
  if (!event) return "That event is no longer in your calendar.";
  await main.patch(record.eventId, movedTo(event, day));
  record.lastWritten = day + record.lastWritten.slice(10);
  delete e.asks;
  e.history.push({ at: new Date(now).toISOString(), what: `your own event moved to ${day}` });
  return `Moved to ${sayDay(day)}.`;
}

export const RANGE = ["2025-01-01T00:00:00+05:30", "2029-01-01T00:00:00+05:30"] as const;
export const isPast = (day: string, now: number) => day < indianDay(now);
