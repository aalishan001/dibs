// Every event here is made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import { again, WAITS } from "../src/core/again.ts";
import { matchEvent, movedTo, readEvent, type Row } from "../src/core/import.ts";
import { CalendarError, type GEvent } from "../src/google/calendar.ts";
import { mainCalendar } from "../src/google/main.ts";
import { act } from "../src/work/actions.ts";
import { fromBackup, toBackup } from "../src/store/backup.ts";
import { applyImport, doneAlready, moveOwn, undoImport, untouched } from "../src/work/import.ts";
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
  assert.deepEqual([done.done, done.tickets, done.titles, done.skipped, done.wrong, done.listOnly], [3, 1, 3, [], [], []]);
  const e = main.state.all;
  assert.match(e.get("rel")!.description!, /^--- Dibs ---\nFilm, Hindi, Drama[\s\S]*--- end of Dibs ---$/);
  assert.match(e.get("old")!.description!, /^with popcorn\n\n--- Dibs ---/);
  assert.deepEqual(e.get("rel")!.extendedProperties!.private, { other: "app", dibs: "movie:1", type: "theatre", v: "1" });
  // The ticket is among the events that are exactly as they were.
  assert.deepEqual(untouched(listed, await main.list("", ""), new Set(["rel", "old", "tv"])), { same: 3, changed: [] });
  assert.equal(deps.cal.state.calls, 0); // the Dibs calendar isn't involved
  assert.deepEqual((await main.list("", "")).filter((e) => !doneAlready(deps.store.data.list)(e)).map((e) => e.id), ["bday", "rep"]); // nothing is offered twice
});

test("two tickets for one film are both remembered, also in a backup, and never written to", async () => {
  const main = fakeMain([ticket("t1", "Purani Haveli", "2026-06-14"), ticket("t2", "Purani Haveli", "2026-06-20")]);
  const store = fakeStore();
  const rows = await Promise.all((await main.list("", "")).map((e) => matchEvent(readEvent(e)!, fakeLookup(DB))));
  const done = await applyImport(rows, main, store, NOW);
  assert.deepEqual([done.done, done.tickets, done.titles, main.state.patches], [0, 2, 1, 0]);
  const { list } = fromBackup(toBackup(store.data.list, undefined, "2026-12-29T00:00:00Z"));
  assert.deepEqual(list["movie:2"]!.tickets, ["t1", "t2"]);
  assert.ok((await main.list("", "")).every(doneAlready(list)));
  await sync({ now: () => NOW, lookup: fakeLookup(DB), cal: fakeCalendar(), store });
  assert.deepEqual(store.data.list["movie:2"]!.tickets, ["t1", "t2"]); // a sync keeps them
  assert.deepEqual([(await undoImport(main, store)).notes, store.data.list, main.state.patches], [[], {}, 0]);
});

test("a refusal is shown in Google's own words", () => {
  assert.equal(new CalendarError(400, "invalid", "Invalid start time.").message, "Google Calendar answered 400 (invalid). It says: Invalid start time.");
  assert.equal(new CalendarError(400, "badRequest", "Bad Request").message, "Google Calendar answered 400 (badRequest).");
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
    assert.deepEqual([r.restored, r.notes], [3, []]);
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

test("the network goes away halfway: what was written is in the list, the rest is handed back and can be finished", async () => {
  const { main, deps, done } = await run(false, (m) => { m.state.failAfter = 1; });
  assert.deepEqual([done.done, done.tickets, done.left.length], [1, 1, 2]);
  assert.match(done.stopped!, /Couldn't reach Google Calendar/);
  assert.equal(Object.keys(deps.store.data.list).length, 1);
  main.state.failAfter = Infinity;
  const again = await applyImport(done.left, main, deps.store, NOW, { more: true });
  assert.deepEqual([again.done, again.stopped, Object.keys(deps.store.data.list).length], [2, undefined, 3]);
  assert.equal((main.state.all.get("rel")!.description!.match(/--- Dibs ---/g) ?? []).length, 1);
  // Both halves are one import, so one undo takes all of it back.
  assert.equal(deps.store.data.imports.length, 1);
  assert.deepEqual([(await undoImport(main, deps.store)).restored, deps.store.data.list, deps.store.data.imports], [3, {}, []]);
  assert.ok([...main.state.all.values()].every((e) => !e.extendedProperties?.private?.dibs && !e.description?.includes("Dibs")));
});

test("one event Google won't let anyone change doesn't stop the others", async () => {
  const { main, deps, done } = await run(false, (m) => { m.state.refuse.add("rel"); });
  assert.deepEqual([done.done, done.left, done.stopped, done.titles], [2, [], undefined, 3]);
  assert.match(done.listOnly.join(), /^CHAAR DIWAARI: Google Calendar answered 403/);
  assert.equal(deps.store.data.list["movie:1"]!.state, "dated"); // the list has it all the same
  assert.deepEqual([(await undoImport(main, deps.store)).restored, deps.store.data.list], [2, {}]);
});

test("the page was closed halfway: a marked event that never got to the list can be finished, once", async () => {
  const { main, deps, rows } = await run();
  deps.store.data.list = {};
  deps.store.data.imports = [];
  const listed = await main.list("", "");
  assert.ok(!listed.some(doneAlready({})));
  const again = rows.map((r) => ({ ...r, found: { ...r.found, event: listed.find((e) => e.id === r.found.event.id)! } }));
  assert.equal((await applyImport(again, main, deps.store, NOW)).done, 3);
  assert.equal(main.state.all.get("old")!.description!.match(/--- Dibs ---/g)!.length, 1);
  assert.deepEqual((await undoImport(main, deps.store)).notes, []);
  assert.equal(main.state.all.get("old")!.description, "with popcorn");
  assert.deepEqual([main.state.all.get("old")!.extendedProperties!.private, main.state.all.get("rel")!.extendedProperties!.private], [{}, { other: "app" }]);
});

test("an undo that stops halfway says so, keeps the backup, and finishes the second time", async () => {
  const { main, deps } = await run();
  main.state.failAfter = main.state.patches + 1;
  const first = await undoImport(main, deps.store);
  assert.match(first.stopped!, /Couldn't reach/);
  assert.deepEqual([first.restored, deps.store.data.imports.length, Object.keys(deps.store.data.list).length], [1, 1, 3]);
  main.state.failAfter = Infinity;
  const second = await undoImport(main, deps.store);
  assert.deepEqual([second.restored, second.stopped, deps.store.data.imports, deps.store.data.list], [2, undefined, [], {}]);
});

test("nothing left to change: no empty import is kept", async () => {
  const { deps, done } = await run(false, (m) => { for (const e of m.state.all.values()) e.updated = "2026-12-29T01:00:00Z"; });
  assert.deepEqual([done.done, done.skipped.length, deps.store.data.imports], [0, 4, []]);
});

test("300 events and a Google that keeps saying it's busy: all of them get done, and undone", async (t) => {
  WAITS.splice(0, WAITS.length, 0, 0, 0, 0, 0);
  t.mock.method(Math, "random", () => 0);
  const many = Array.from({ length: 300 }, (_, i) => typed(`e${i}`, `Film Number ${i}`, "2027-01-08"));
  const google = fakeMain(many);
  let [asked, busy, waits] = [0, 0, 0];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    // Every fifth answer is a refusal of one of the kinds that pass, and one is no answer at all.
    if (++asked % 5 === 0) {
      const kind = ++busy % 4;
      if (kind === 0) throw new TypeError("Failed to fetch");
      return Response.json({ error: { errors: [{ reason: kind === 1 ? "rateLimitExceeded" : "backendError" }] } }, { status: kind === 1 ? 403 : kind === 2 ? 429 : 503 });
    }
    const id = decodeURIComponent(new URL(url).pathname.split("/events/")[1] ?? "");
    if (!id) return Response.json({ items: await google.list("", "") });
    return Response.json(init.method === "PATCH" ? await google.patch(id, JSON.parse(String(init.body))) : await google.get(id));
  });
  const main = mainCalendar("made-up", () => waits++);
  const db = many.map((_, i) => film({ tmdbId: i + 1, title: `Film Number ${i}`, india: { theatre: "2027-01-08" } }));
  const store = fakeStore();
  const rows = (await main.list("a", "b")).map((e): Row => ({ found: readEvent(e)!, work: db[Number(e.id.slice(1))]!, slot: "theatre", sure: true, why: "" }));
  const seen: number[] = [];
  const done = await applyImport(rows, main, store, NOW, { progress: (n) => seen.push(n) });
  assert.deepEqual([done.done, done.titles, done.stopped, done.left, done.wrong, seen.at(-1)], [300, 300, undefined, [], [], 300]);
  assert.ok(waits > 50, `${waits} waits`);
  assert.deepEqual([(await undoImport(main, store)).restored, store.data.list], [300, {}]);
});

test("only failures that pass are tried again", async () => {
  WAITS.splice(0, WAITS.length, 0, 0);
  for (const [e, tries] of [[new CalendarError(0, ""), 3], [new CalendarError(403, "userRateLimitExceeded"), 3], [new CalendarError(500, ""), 3], [new CalendarError(403, "quotaExceeded"), 1], [new CalendarError(401, "authError"), 1], [new CalendarError(400, "eventTypeRestriction"), 1], [new Error("a bug"), 1]] as const) {
    let n = 0;
    await assert.rejects(again(async () => { n++; throw e; }), e);
    assert.equal(n, tries, e.message);
  }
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
