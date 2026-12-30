// Writes an import, and takes it back. The backup is saved before the first change.
import { indianDay } from "../core/dates.ts";
import type { Entry, Slot } from "../core/entry.ts";
import { eventText, sayDay } from "../core/events.ts";
import { addToList, MAIN, movedTo, type Row } from "../core/import.ts";
import type { List } from "../core/merge.ts";
import { CalendarError, type GEvent } from "../google/calendar.ts";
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

// Some refusals are about one event only. Anything else would hit every event after it too.
const justThis = (e: unknown) => e instanceof CalendarError && ([400, 404, 409, 410, 412].includes(e.status) || (e.status === 403 && /forbidden|organizer|restriction/i.test(e.reason)));
const why = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const dibsOf = (e: GEvent) => e.extendedProperties?.private?.dibs;
// The hidden fields an event had before Dibs. "type" and "v" are only ours next to "dibs".
function hiddenBefore(e: GEvent): Record<string, string> {
  const { dibs, type, v, ...rest } = e.extendedProperties?.private ?? {};
  return dibs ? rest : { ...rest, ...(type ? { type } : {}), ...(v ? { v } : {}) };
}

// An event is done when the film it belongs to is in the list. One that Dibs marked but never got to list,
// because the page was closed halfway, counts as not done, so it can be finished.
export function doneAlready(list: List): (e: GEvent) => boolean {
  const ids = new Set(Object.values(list).flatMap((e) => [...(e.tickets ?? []), ...Object.values(e.events).filter((r) => r.calendarId === MAIN).map((r) => r.eventId)]));
  return (e) => ids.has(e.id) || !!list[dibsOf(e) ?? ""];
}

export type Applied = {
  done: number; // events with details now
  tickets: number; // only read: they are in the list, and the events stay as they were
  titles: number;
  listOnly: string[]; // Google refused to change the event, so only the list has it
  skipped: string[];
  wrong: string[];
  left: Row[]; // not reached, because of something that would have stopped every event
  stopped?: string;
};
type Run = { progress?: (n: number) => void; more?: boolean }; // more: the rest of an import that stopped

export async function applyImport(rows: Row[], main: Main, store: Store, now: number, { progress = () => {}, more = false }: Run = {}): Promise<Applied> {
  const out: Applied = { done: 0, tickets: 0, titles: 0, listOnly: [], skipped: [], wrong: [], left: [] };
  const data = await store.load();
  const chosen = rows.filter((r) => r.work).sort((a, b) => a.found.day.localeCompare(b.found.day));

  // Fresh, complete copies of every event that is about to change, read in one go.
  const fresh = new Map((await main.list(...RANGE)).map((e) => [e.id, e]));
  const copies = new Map<string, GEvent>();
  for (const { found } of chosen) {
    const e = fresh.get(found.event.id);
    if (!e || e.status === "cancelled") out.skipped.push(`${found.name}: the event is gone`);
    else if (e.updated !== found.event.updated) out.skipped.push(`${found.name}: the event changed while you were looking. Run the import again for it`);
    else copies.set(e.id, e);
  }
  const ready = chosen.filter((r) => copies.has(r.found.event.id));
  if (!ready.length) return out;
  const last = more ? data.imports.at(-1) : undefined;
  const earlier = last ? data.imports.slice(0, -1) : data.imports;
  const preview = structuredClone(data.list);
  const entries = new Map(ready.map((r) => [r.found.event.id, addToList(preview, r, now)]));
  const were = Object.fromEntries([...entries.values()].map((e) => [e.id, data.list[e.id] ?? null]));
  const backup = (events: GEvent[]): ImportRun => ({ at: last?.at ?? new Date(now).toISOString(), events: [...(last?.events ?? []), ...events.filter((e) => !last?.events.some((x) => x.id === e.id))], entries: { ...were, ...last?.entries } });
  await store.save({ imports: [...earlier, backup([...copies.values()])] });

  // The list gets exactly the ones that are finished, always in the same order, and every
  // few events, so closing the page halfway loses nothing.
  const finished = new Set<string>();
  const gone = new Set<string>();
  let saving: Promise<void> = Promise.resolve();
  const saveList = () => (saving = saving.then(async () => {
    const list = structuredClone(data.list);
    out.titles = new Set(ready.filter((r) => finished.has(r.found.event.id)).map((r) => addToList(list, r, now).id)).size;
    await store.save({ list });
  }));

  let stopped: unknown;
  await each(ready, async (r) => {
    if (stopped) return;
    const before = copies.get(r.found.event.id)!;
    const finish = () => {
      finished.add(before.id);
      if (finished.size % 20 === 0) void saveList();
      progress(finished.size);
    };
    // Gmail made this event. Google refuses changes to it, and the list can hold everything there is to say.
    if (r.found.kind === "ticket") return void (out.tickets++, finish());
    const entry = entries.get(before.id)!;
    const hidden = { ...before.extendedProperties?.private, dibs: entry.id, type: r.slot, v: "1" };
    const text = entry.dates[r.slot] ? { description: withBlock(withoutBlock(before.description ?? ""), eventText(entry, r.slot, entry.dates[r.slot]!)) } : {};
    try {
      const after = await main.patch(before.id, { ...text, extendedProperties: { private: hidden } });
      out.done++;
      const wrong = changedFields(before, after);
      if (wrong.length) out.wrong.push(`${r.found.name}: ${wrong.join(", ")} changed`);
    } catch (e) {
      if (!justThis(e)) return void (stopped = e);
      const { status } = e as CalendarError;
      if (status === 404 || status === 410) return void (gone.add(before.id), out.skipped.push(`${r.found.name}: the event is gone`));
      out.listOnly.push(`${r.found.name}: ${why(e)}`);
    }
    finish();
  });
  await saveList();

  if (stopped) {
    out.stopped = why(stopped);
    out.left = ready.filter((r) => !finished.has(r.found.event.id) && !gone.has(r.found.event.id));
  }
  // The backup keeps only what this import really touched. An event whose answer got lost may
  // have been changed too, so after a stop everything stays in it.
  if (!stopped) await store.save({ imports: finished.size || last ? [...earlier, backup([...copies.values()].filter((e) => finished.has(e.id)))] : earlier });
  return out;
}

export type Undone = { restored: number; notes: string[]; stopped?: string };
export async function undoImport(main: Main, store: Store): Promise<Undone> {
  const { imports, list } = await store.load();
  const run = imports.at(-1);
  if (!run) return { restored: 0, notes: ["There is no import to undo."] };
  const notes: string[] = [];
  let restored = 0;
  let stopped: unknown;
  const current = new Map((await main.list(...RANGE)).map((e) => [e.id, e]));
  await each(run.events, async (before) => {
    if (stopped) return;
    try {
      const now = current.get(before.id) ?? (await main.get(before.id));
      if (!now || now.status === "cancelled") return void notes.push(`${before.summary}: you deleted this event since, so it stays deleted`);
      if (!dibsOf(now)) return; // never written, or undone already
      // Cuts out only what Dibs added, so notes written since then survive.
      const text = withoutBlock(now.description ?? "");
      // Google doesn't say if hidden fields are merged or replaced. This is right either way.
      const hidden = { dibs: null, type: null, v: null, ...hiddenBefore(before) };
      const after = await main.patch(before.id, { ...(text !== (now.description ?? "") ? { description: text } : {}), extendedProperties: { private: hidden } });
      if ((after.description ?? "") !== withoutBlock(before.description ?? "")) notes.push(`${before.summary}: kept the text you changed since`);
      restored++;
    } catch (e) {
      if (justThis(e)) notes.push(`${before.summary}: Google didn't let Dibs put this one back. ${why(e)}`);
      else stopped = e;
    }
  });
  // Not finished: the backup and the list stay, and a second try skips what is done.
  if (stopped) return { restored, notes, stopped: why(stopped) };
  const ours = new Set(run.events.map((e) => e.id));
  for (const [id, before] of Object.entries(run.entries)) {
    const e = list[id];
    if (!e) continue;
    for (const [slot, r] of Object.entries(e.events)) if (r.calendarId === MAIN && ours.has(r.eventId)) delete e.events[slot as Slot];
    const tickets = (e.tickets ?? []).filter((t) => !ours.has(t));
    if (tickets.length) e.tickets = tickets;
    else delete e.tickets;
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
