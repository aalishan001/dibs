import assert from "node:assert/strict";
import { test } from "node:test";
import type { Video, Work } from "../src/core/entry.ts";
import { fromBackup, fromEvents, toBackup, toCsv } from "../src/store/backup.ts";
import { act } from "../src/work/actions.ts";
import { claim } from "../src/work/click.ts";
import { sync } from "../src/work/sync.ts";
import { fakeCalendar, fakeLookup, fakeStore, film } from "./fakes.ts";

function setup(db: Work[]) {
  let now = Date.parse("2026-12-29T18:30:00+05:30");
  const deps = { now: () => now, lookup: fakeLookup(db), cal: fakeCalendar(), store: fakeStore() };
  const click = (title: string, more: Partial<Video> = {}) => claim({ id: "video_aaaaa", title, channel: "Tiny Films India", description: "", published: "2026-12-20T10:00:00+05:30", ...more }, deps);
  return { deps, db, click, list: () => deps.store.data.list, at: (day: string) => { now = Date.parse(`${day}T12:00:00+05:30`); }, shown: () => deps.cal.events().map((e) => `${e.start?.date} ${e.summary}`).sort() };
}

test("a waiting title gets its date, its events, and a line in the summary", async () => {
  const s = setup([film({ tmdbId: 1, title: "Raat Ki Rani" }), film({ tmdbId: 2, title: "Lamba Safar" })]);
  await s.click("Raat Ki Rani | Teaser");
  await s.click("Lamba Safar | Teaser", { id: "video_bbbbb" });
  s.db[0]!.india.theatre = "2027-03-12";
  const r = await sync(s.deps);
  assert.equal(r.text, "1 date set, 0 moved, 1 still waiting.");
  assert.deepEqual(r.set, ["Raat Ki Rani: Fri 12 Mar 2027"]);
  assert.deepEqual(s.shown(), ["2027-03-12 Raat Ki Rani · Theatres", "2027-05-07 Raat Ki Rani · OTT (expected)"]);
});

test("a moved date moves both events and keeps the old date in the history", async () => {
  const s = setup([film({ tmdbId: 1, title: "Chaar Diwaari", india: { theatre: "2027-01-08" } })]);
  await s.click("Chaar Diwaari | Trailer");
  s.db[0]!.india.theatre = "2027-02-05";
  const r = await sync(s.deps);
  assert.deepEqual(r.moved, ["Chaar Diwaari: 8 Jan to Fri 5 Feb 2027"]);
  assert.deepEqual(s.shown(), ["2027-02-05 Chaar Diwaari · Theatres", "2027-04-02 Chaar Diwaari · OTT (expected)"]);
  assert.ok(s.list()["movie:1"]!.history.some((h) => /moved from 2027-01-08 to 2027-02-05/.test(h.what)));
});

test("month only becomes the real day", async () => {
  const s = setup([film({ tmdbId: 1, title: "Kaala Pani" })]);
  await s.click("Kaala Pani | Teaser | In Cinemas March 2027");
  assert.deepEqual(s.shown(), ["2027-03-01 Kaala Pani · Mar 2027 (date not final)"]);
  s.db[0]!.india.theatre = "2027-03-19";
  await sync(s.deps);
  assert.deepEqual(s.shown()[0], "2027-03-19 Kaala Pani · Theatres");
});

test("the real streaming date replaces the expected one, in the same event", async () => {
  const s = setup([film({ tmdbId: 1, title: "Chaar Diwaari", india: { theatre: "2027-01-08" } })]);
  await s.click("Chaar Diwaari | Trailer");
  const id = s.list()["movie:1"]!.events.ott!.eventId;
  s.db[0]!.india.digital = "2027-02-26";
  s.db[0]!.platforms = ["Netflix"];
  s.at("2027-01-20");
  await sync(s.deps);
  assert.deepEqual(s.shown(), ["2027-01-08 Chaar Diwaari · Theatres", "2027-02-26 Chaar Diwaari · Netflix"]);
  assert.equal(s.list()["movie:1"]!.events.ott!.eventId, id);
});

test("a fresh trailer's date isn't overruled by an old one in the database", async () => {
  const s = setup([film({ tmdbId: 1, title: "Neela Aasman", india: { theatre: "2027-02-05" }, trailers: ["video_aaaaa"] })]);
  await s.click("Neela Aasman | Trailer | In Cinemas 22 January 2027");
  const r = await sync(s.deps);
  assert.deepEqual([r.moved, s.shown()[0]], [[], "2027-01-22 Neela Aasman · Theatres"]);
});

test("events the user moved or deleted are left alone, and listed", async () => {
  const s = setup([film({ tmdbId: 1, title: "Chaar Diwaari", india: { theatre: "2027-01-08" } }), film({ tmdbId: 2, title: "Lamba Safar", india: { theatre: "2027-02-05" } })]);
  await s.click("Chaar Diwaari | Trailer");
  await s.click("Lamba Safar | Trailer", { id: "video_bbbbb" });
  const events = s.deps.cal.state.calendars.get("calendar-1")!;
  events.get("dibsm1t")!.start = { date: "2027-01-10" };
  await s.deps.cal.remove("calendar-1", "dibsm2t");
  s.db[0]!.india.theatre = "2027-01-15";
  s.db[1]!.india.theatre = "2027-02-12";
  const r = await sync(s.deps);
  assert.equal(events.get("dibsm1t")!.start!.date, "2027-01-10");
  assert.equal(events.get("dibsm2t")!.status, "cancelled");
  assert.equal(r.asks.length, 2);
  assert.match(r.text, /2 need you/);
  assert.equal(await act({ do: "accept", id: "movie:1" }, s.deps), "Kept your version.");
  assert.equal(s.list()["movie:1"]!.dates.theatre!.day, "2027-01-10");
  events.get("dibsm1t")!.summary = "Movie night";
  await sync(s.deps);
  await act({ do: "accept", id: "movie:1" }, s.deps);
  assert.deepEqual((await sync(s.deps)).moved, []);
  assert.equal(events.get("dibsm1t")!.summary, "Movie night"); // a new name stays too
});

test("a film that wasn't listed gets matched later, without a second entry", async () => {
  const s = setup([]);
  await s.click("Ghar Wapsi 1947 | Trailer | In Cinemas 15 January 2027");
  s.db.push(film({ tmdbId: 7, title: "Ghar Wapsi 1947", india: { theatre: "2027-01-15" }, genres: ["Drama"] }));
  await sync(s.deps);
  assert.deepEqual([Object.keys(s.list()), s.list()["movie:7"]!.genres, s.deps.cal.events().length], [["movie:7"], ["Drama"], 2]);
});

test("time passes: dated becomes out, and nothing new is written", async () => {
  const s = setup([film({ tmdbId: 1, title: "Chaar Diwaari", india: { theatre: "2027-01-08" } })]);
  await s.click("Chaar Diwaari | Trailer");
  s.at("2027-04-01");
  await sync(s.deps);
  assert.equal(s.list()["movie:1"]!.state, "out");
});

test("TMDB's details are refreshed or forgotten before 6 months", async () => {
  const s = setup([film({ tmdbId: 1, title: "Chaar Diwaari", india: { theatre: "2027-01-08" }, genres: ["Drama"], platforms: ["Netflix"] })]);
  await s.click("Chaar Diwaari | Trailer");
  await act({ do: "watched", id: "movie:1" }, s.deps);
  s.at("2027-06-20");
  await sync(s.deps);
  assert.equal(s.list()["movie:1"]!.tmdbAt!.slice(0, 10), "2027-06-20");
  assert.equal(s.list()["movie:1"]!.state, "watched");
  s.at("2027-12-28");
  s.deps.lookup.state.down = new Error("Couldn't reach TMDB.");
  await sync(s.deps);
  assert.deepEqual([s.list()["movie:1"]!.genres, s.list()["movie:1"]!.tmdbAt, s.list()["movie:1"]!.title], [[], undefined, "Chaar Diwaari"]);
});

test("the network goes away in the middle: nothing is lost", async () => {
  const s = setup([film({ tmdbId: 1, title: "Raat Ki Rani" })]);
  await s.click("Raat Ki Rani | Teaser");
  s.deps.lookup.state.down = new Error("Couldn't reach TMDB.");
  const r = await sync(s.deps);
  assert.match(r.failed.join(), /Couldn't reach TMDB/);
  assert.equal(s.list()["movie:1"]!.state, "waiting");
});

test("the Dibs calendar was deleted: sync writes it again", async () => {
  const s = setup([film({ tmdbId: 1, title: "Chaar Diwaari", india: { theatre: "2027-01-08" } })]);
  await s.click("Chaar Diwaari | Trailer");
  s.deps.cal.state.calendars.clear();
  await sync(s.deps);
  assert.deepEqual([s.shown().length, s.deps.store.data.settings.calendarId], [2, "calendar-2"]);
});

test("by hand: set a date, mark watched, drop, bring back, remove", async () => {
  const s = setup([film({ tmdbId: 1, title: "Raat Ki Rani" })]);
  await s.click("Raat Ki Rani | Teaser");
  assert.equal(await act({ do: "date", id: "movie:1", slot: "theatre", day: "2027-02-31" }, s.deps), "That isn't a real date.");
  await act({ do: "date", id: "movie:1", slot: "theatre", day: "2027-02-12" }, s.deps);
  assert.equal(s.shown().length, 2);
  s.db[0]!.india.theatre = "2027-04-02";
  await sync(s.deps);
  assert.equal(s.shown()[0], "2027-02-12 Raat Ki Rani · Theatres"); // a date set by hand stays
  await act({ do: "drop", id: "movie:1" }, s.deps);
  assert.deepEqual(s.shown(), []);
  await act({ do: "restore", id: "movie:1" }, s.deps);
  assert.equal(s.shown().length, 2);
  await act({ do: "remove", id: "movie:1" }, s.deps);
  assert.deepEqual([s.shown(), s.list()], [[], {}]);
});

test("fixing a wrong match replaces the film and its events", async () => {
  const s = setup([film({ tmdbId: 1, title: "Parchhai", india: { theatre: "2027-03-05" } }), film({ tmdbId: 2, title: "Parchhaiyan", india: { theatre: "2027-05-07" } })]);
  await s.click("Parchhai | Trailer");
  await act({ do: "match", id: "movie:1", to: { kind: "movie", tmdbId: 2, title: "Parchhaiyan", original: "", language: "hi" } }, s.deps);
  assert.deepEqual([Object.keys(s.list()), s.shown()[0]], [["movie:2"], "2027-05-07 Parchhaiyan · Theatres"]);
});

test("backup and restore give the same list back, without keys", async () => {
  const s = setup([film({ tmdbId: 1, title: "Chaar Diwaari", india: { theatre: "2027-01-08" } }), film({ tmdbId: 2, title: "Raat Ki Rani" })]);
  await s.click("Chaar Diwaari | Trailer");
  await s.click("Raat Ki Rani | Teaser", { id: "video_bbbbb" });
  const text = toBackup(s.list(), "calendar-1", "2026-12-29T00:00:00Z");
  assert.doesNotMatch(text, /tmdbKey|clientId|hint"/);
  const back = fromBackup(text);
  assert.deepEqual([back.list, back.calendarId, back.skipped], [s.list(), "calendar-1", 0]);
});

test("a broken or hostile backup is refused or cleaned", () => {
  for (const bad of ["", "{}", "[]", '{"app":"other","list":{}}']) assert.throws(() => fromBackup(bad), /isn't a Dibs backup/);
  assert.throws(() => fromBackup('{"app":"dibs","version":99,"list":{}}'), /newer/);
  const r = fromBackup(JSON.stringify({ app: "dibs", version: 1, list: { a: { id: "../x", kind: "movie", title: "x", state: "dated" }, b: { id: "movie:1", kind: "movie", title: "Fine", state: "dated", dates: { theatre: { day: "soon" } }, extra: 1, videos: [1, "ok"] }, __proto__: { id: "movie:2" } } }));
  assert.deepEqual([Object.keys(r.list), r.skipped, r.list["movie:1"]!.dates, r.list["movie:1"]!.videos], [["movie:1"], 1, {}, ["ok"]]);
});

test("rebuilding from the calendar brings dated titles back", async () => {
  const s = setup([film({ tmdbId: 1, title: "Chaar Diwaari", india: { theatre: "2027-01-08" } }), film({ tmdbId: 5, kind: "series", title: "Kaali Ghaati", seasons: [{ n: 2, day: "2027-01-15" }], platforms: ["Sony LIV"] })]);
  await s.click("Chaar Diwaari | Trailer");
  await s.click("Kaali Ghaati Season 2 | Trailer", { id: "video_bbbbb" });
  const list = fromEvents(await s.deps.cal.all("calendar-1"), "calendar-1", "2026-12-29T00:00:00Z");
  assert.deepEqual(Object.keys(list).sort(), ["movie:1", "tv:5:s2"]);
  assert.deepEqual([list["tv:5:s2"]!.title, list["tv:5:s2"]!.season, list["movie:1"]!.dates.ott!.status], ["Kaali Ghaati", 2, "expected"]);
  // And the next sync finds nothing changed.
  s.deps.store.data.list = list;
  const r = await sync(s.deps);
  assert.deepEqual([r.moved, r.asks, s.deps.cal.events().length], [[], [], 3]);
});

test("a spreadsheet can't be tricked by a title", () => {
  const csv = toCsv(fromBackup(JSON.stringify({ app: "dibs", version: 1, list: { a: { id: "movie:1", kind: "movie", title: '=HYPERLINK("x")', state: "waiting" } } })).list);
  assert.match(csv, /"'=HYPERLINK\(""x""\)"/);
});
