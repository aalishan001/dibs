// Every event here is made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import { matchEvent, movedTo, readEvent, type Row } from "../src/core/import.ts";
import type { GEvent } from "../src/google/calendar.ts";
import { act } from "../src/work/actions.ts";
import { applyImport, moveOwn, undoImport, untouched } from "../src/work/import.ts";
import { sync } from "../src/work/sync.ts";
import { fakeCalendar, fakeLookup, fakeMain, fakeStore, film } from "./fakes.ts";

const NOW = Date.parse("2026-12-29T18:30:00+05:30");
const typed = (id: string, summary: string, day: string, more: Partial<GEvent> = {}): GEvent => ({ id, summary, start: { date: day }, end: { date: movedTo({ id, start: { date: day }, end: { date: day } }, day).end!.date! }, ...more });
const slot = (day: string, from = "10:00", to = "11:00") => ({ start: { dateTime: `${day}T${from}:00+05:30`, timeZone: "Asia/Kolkata" }, end: { dateTime: `${day}T${to}:00+05:30`, timeZone: "Asia/Kolkata" } });
const ticket = (id: string, title: string, day: string): GEvent => ({ id, summary: `Movie: ${title}`, location: "Made Up Cinema", eventType: "fromGmail", ...slot(day, "19:00", "22:00") });

const DB = [
  film({ tmdbId: 1, title: "Chaar Diwaari", india: { theatre: "2027-01-08" }, genres: ["Drama"] }),
  film({ tmdbId: 2, title: "Purani Haveli", india: { theatre: "2026-06-12" } }),
  film({ tmdbId: 3, title: "Dentist", world: "1998-04-01" }),
  film({ tmdbId: 4, title: "Milan", india: { theatre: "2011-02-02" } }),
  film({ tmdbId: 5, kind: "series", title: "Kaali Ghaati", platforms: ["Sony LIV"], seasons: [{ n: 1, day: "2024-01-01" }, { n: 3, day: "2027-02-12" }] }),
  film({ tmdbId: 6, title: "Do Raaste", india: { theatre: "2026-03-06" } }),
  film({ tmdbId: 7, title: "Do Raaste", language: "ta", india: { theatre: "2026-03-13" } }),
  film({ tmdbId: 8, title: "Khoya Sheher", india: { theatre: "2026-08-07", digital: "2026-10-02" }, platforms: ["Netflix"] }),
];

test("reads typed titles the way people write them", () => {
  for (const [summary, name, season] of [
    ["CHAAR DIWAARI", "CHAAR DIWAARI"], ["CHAAR DIWAARI MOVIE", "CHAAR DIWAARI"], ["Kaali Ghaati S3", "Kaali Ghaati", 3], ["Kaali Ghaati Season 3 (some site)", "Kaali Ghaati", 3],
    ["Chaar Diwaari - release", "Chaar Diwaari"], ["Khoya Sheher on Netflix", "Khoya Sheher"], ["Movie", "Movie"], ["2012", "2012"],
  ] as [string, string, number?][]) {
    const f = readEvent(typed("a", summary, "2027-01-08"));
    assert.deepEqual([f?.name, f?.season, f?.kind], [name, season, "typed"], summary);
  }
  assert.deepEqual([readEvent(ticket("t", "Purani Haveli (U/A) - Hindi 2D", "2026-06-13"))?.name], ["Purani Haveli"]);
});

test("everything that isn't ours is dropped before anything looks at it", () => {
  const day = "2027-01-08";
  const others: GEvent[] = [
    typed("1", "Milan", day, { recurrence: ["RRULE:FREQ=YEARLY"] }), typed("2", "Milan", day, { recurringEventId: "x" }), typed("3", "Milan", day, { attendees: [{ self: true }, {}] }),
    typed("4", "Milan", day, { hangoutLink: "https://meet.example" }), typed("5", "Milan", day, { conferenceData: {} }), typed("6", "Milan", day, { eventType: "birthday" }), typed("7", "Milan", day, { eventType: "outOfOffice" }),
    typed("8", "Milan", day, { status: "cancelled" }), { id: "9", summary: "Milan", start: { date: day }, end: { date: "2027-01-14" } }, { id: "10", summary: "Flight to Milan", eventType: "fromGmail", ...slot(day) }, { id: "11", start: { date: day } },
  ];
  for (const e of others) assert.equal(readEvent(e), null, JSON.stringify(e));
});

test("private-looking titles are not looked up unless the user ticks them", () => {
  for (const e of [typed("1", "Dentist", "2027-01-08"), typed("2", "Asha birthday", "2027-01-08"), typed("3", "Pay the rent", "2027-01-08"), typed("4", "Milan", "2027-01-08", { description: "bring the papers" }), typed("5", "Milan", "2027-01-08", { location: "Cafe" }), { id: "6", summary: "Milan", ...slot("2027-01-08", "10:00", "13:00") }]) assert.equal(readEvent(e)?.likely, false, e.summary);
  assert.equal(readEvent(typed("7", "Chaar Diwaari", "2027-01-08"))?.likely, true);
  assert.equal(readEvent({ id: "8", summary: "Chaar Diwaari", ...slot("2027-01-08") })?.likely, true);
});

const match = async (e: GEvent) => matchEvent(readEvent(e)!, fakeLookup(DB));
test("ticked by itself only with the same name and a release within 14 days", async () => {
  for (const [e, sure, why] of [
    [typed("a", "Chaar Diwaari", "2027-01-08"), true, /Same name, on the India release/],
    [typed("a", "Chaar Diwaari", "2027-01-20"), true, /12 days from the India release/],
    [typed("a", "Chaar Diwaari", "2027-01-23"), false, /but the India release is Fri 8 Jan 2027/],
    [typed("a", "Milan", "2027-01-08"), false, /but the India release is Wed 2 Feb 2011/],
    [typed("a", "Do Raaste", "2026-03-10"), false, /Another one fits too/],
    [typed("a", "Kaali Ghaati S3", "2027-02-12"), true, /on season 3/],
    [typed("a", "Khoya Sheher", "2026-10-02"), true, /on the streaming date in India/],
    [typed("a", "Something Private", "2027-01-08"), false, /No film/],
  ] as [GEvent, boolean, RegExp][]) {
    const r = await match(e);
    assert.equal(r.sure, sure, `${e.summary} ${e.start!.date}: ${r.why}`);
    assert.match(r.why, why);
  }
});

const mine = (): GEvent[] => [
  typed("rel", "CHAAR DIWAARI", "2027-01-08", { reminders: { useDefault: true }, colorId: "5", extendedProperties: { private: { other: "app" } } }),
  typed("old", "Purani Haveli", "2026-06-12", { description: "with popcorn" }),
  ticket("tik", "Purani Haveli", "2026-06-14"),
  { id: "tv", summary: "Kaali Ghaati S3", ...slot("2027-02-12") },
  typed("bday", "Asha birthday", "2027-01-08"),
  typed("rep", "Milan", "2027-01-08", { recurrence: ["RRULE:FREQ=YEARLY"] }),
];
async function run(replaces = false, before?: (m: ReturnType<typeof fakeMain>) => void) {
  const main = fakeMain(mine(), replaces);
  const deps = { now: () => NOW, lookup: fakeLookup(DB), cal: fakeCalendar(), store: fakeStore() };
  const listed = await main.list("", "");
  const rows: Row[] = [];
  for (const e of listed) { const f = readEvent(e); if (f && f.name !== "Asha birthday") rows.push(await matchEvent(f, deps.lookup)); }
  before?.(main);
  return { main, deps, listed, rows, done: await applyImport(rows, main, deps.store, NOW) };
}

test("apply adds a block and hidden fields, and nothing else changes", async () => {
  const { main, deps, listed, done } = await run();
  assert.deepEqual([done.done, done.titles, done.skipped, done.wrong], [4, 3, [], []]);
  const e = main.state.all;
  assert.match(e.get("rel")!.description!, /^--- Dibs ---\nFilm, Hindi, Drama[\s\S]*--- end of Dibs ---$/);
  assert.match(e.get("old")!.description!, /^with popcorn\n\n--- Dibs ---/);
  assert.equal(e.get("tik")!.description, undefined);
  assert.deepEqual(e.get("rel")!.extendedProperties!.private, { other: "app", dibs: "movie:1", type: "theatre", v: "1" });
  assert.equal(e.get("tik")!.extendedProperties!.private!.type, "ticket");
  assert.deepEqual(untouched(listed, await main.list("", ""), new Set(["rel", "old", "tik", "tv"])), { same: 2, changed: [] });
  assert.equal(deps.cal.state.calls, 0); // the Dibs calendar isn't involved
});

test("a typed date and a later ticket are one entry, marked watched", async () => {
  const { deps } = await run();
  const { list } = deps.store.data;
  assert.deepEqual(Object.keys(list).sort(), ["movie:1", "movie:2", "tv:5:s3"]);
  assert.deepEqual([list["movie:2"]!.state, list["movie:2"]!.dates.theatre!.day, list["movie:2"]!.origin], ["watched", "2026-06-12", "import"]);
  assert.deepEqual([list["movie:1"]!.state, list["tv:5:s3"]!.state, list["tv:5:s3"]!.dates.premiere!.day], ["dated", "dated", "2027-02-12"]);
});

for (const replaces of [false, true]) {
  test(`undo puts every event back exactly (hidden fields ${replaces ? "replaced" : "merged"})`, async () => {
    const { main, deps } = await run(replaces);
    const r = await undoImport(main, deps.store);
    assert.deepEqual([r.restored, r.notes], [4, []]);
    const strip = (e: GEvent) => { const { updated: _, extendedProperties: x, description: d, ...rest } = e; return { ...rest, d: d ?? "", hidden: x?.private ?? {} }; };
    assert.deepEqual([...main.state.all.values()].map(strip), fakeMain(mine()).state.all.values().toArray().map(strip));
    assert.deepEqual([deps.store.data.list, deps.store.data.imports], [{}, []]);
  });
}

test("undo keeps notes the user wrote after the import", async () => {
  const { main, deps } = await run();
  main.state.all.get("rel")!.description += "\nbook early";
  await undoImport(main, deps.store);
  assert.equal(main.state.all.get("rel")!.description!.trim(), "book early");
});

test("the backup is saved before the first change", async () => {
  let first = true;
  const main = fakeMain(mine());
  const store = fakeStore();
  main.state.beforePatch = () => { if (first) assert.equal(store.data.imports[0]!.events.length, 1); first = false; };
  await applyImport([await matchEvent(readEvent((await main.get("rel"))!)!, fakeLookup(DB))], main, store, NOW);
  assert.equal(first, false);
});

test("the network goes away halfway: only what was written is in the list, and a second run finishes it", async () => {
  const { main, deps, done } = await run(false, (m) => { m.state.failAfter = 1; });
  assert.equal(done.done, 1);
  assert.match(done.skipped.join(), /Couldn't reach Google Calendar/);
  assert.equal(Object.keys(deps.store.data.list).length, 1);
  main.state.failAfter = Infinity;
  const rows: Row[] = [];
  for (const e of await main.list("", "")) { const f = readEvent(e); if (f && f.name !== "Asha birthday" && !e.extendedProperties?.private?.dibs) rows.push(await matchEvent(f, deps.lookup)); }
  const again = await applyImport(rows, main, deps.store, NOW);
  assert.deepEqual([again.done, Object.keys(deps.store.data.list).length, deps.store.data.imports.length], [3, 3, 2]);
  assert.equal((main.state.all.get("rel")!.description!.match(/--- Dibs ---/g) ?? []).length, 1);
});

test("an event that changed while the table was open is skipped", async () => {
  const { main, done } = await run(false, (m) => { m.state.all.get("rel")!.updated = "2026-12-29T01:00:00Z"; });
  assert.match(done.skipped.join(), /changed while you were looking/);
  assert.equal(main.state.all.get("rel")!.description, undefined);
});

test("after an import, sync says when a film moved but leaves the user's own event alone", async () => {
  const { main, deps } = await run();
  const db = structuredClone(DB);
  db[0]!.india.theatre = "2027-01-22";
  const r = await sync({ ...deps, lookup: fakeLookup(db) });
  assert.match(r.asks.join(), /Chaar Diwaari: The date is now 2027-01-22, but your own calendar event is on 2027-01-08/);
  assert.equal(r.asks.length, 1); // not for the ticket, whose day is when they went
  assert.equal(main.state.all.get("rel")!.start!.date, "2027-01-08");
  const { list } = await deps.store.load();
  assert.equal(await moveOwn(list, "movie:1", main, NOW), "Moved to Fri 22 Jan 2027.");
  assert.deepEqual([main.state.all.get("rel")!.start!.date, main.state.all.get("rel")!.end!.date], ["2027-01-22", "2027-01-22"]);
  await deps.store.save({ list });
  assert.deepEqual((await sync({ ...deps, lookup: fakeLookup(db) })).asks, []);
});

test("keeping your own date for an imported event sticks", async () => {
  const { deps } = await run();
  const db = structuredClone(DB);
  db[0]!.india.theatre = "2027-01-22";
  await sync({ ...deps, lookup: fakeLookup(db) });
  await act({ do: "accept", id: "movie:1" }, deps);
  assert.deepEqual([(await sync({ ...deps, lookup: fakeLookup(db) })).asks, deps.store.data.list["movie:1"]!.dates.theatre!.day], [[], "2027-01-08"]);
});

test("moving a timed event keeps its time, across a month end", () => {
  assert.deepEqual(movedTo({ id: "x", ...slot("2027-01-30") }, "2027-02-01"), slot("2027-02-01"));
});
