import assert from "node:assert/strict";
import { test } from "node:test";
import type { Video, Work } from "../src/core/entry.ts";
import { eventId } from "../src/core/events.ts";
import { CalendarError } from "../src/google/calendar.ts";
import { migrate } from "../src/store/store.ts";
import { Plain } from "../src/core/plain.ts";
import { claim, retryPending, undoClaim } from "../src/work/click.ts";
import { fakeCalendar, fakeLookup, fakeStore, film } from "./fakes.ts";

const NOW = Date.parse("2026-12-29T18:30:00+05:30");
function setup(db: Work[] = [
  film({ tmdbId: 1, title: "Chaar Diwaari", india: { theatre: "2027-01-08" }, trailers: ["chaar_offic"] }),
  film({ tmdbId: 2, title: "Raat Ki Rani" }),
]) {
  const deps = { now: () => NOW, lookup: fakeLookup(db), cal: fakeCalendar(), store: fakeStore() };
  const video = (title: string, more: Partial<Video> = {}): Video => ({ id: "video_aaaaa", title, channel: "Tiny Films India", description: "", published: "2026-12-20T10:00:00+05:30", ...more });
  return { deps, video, db, click: (title: string, more?: Partial<Video>) => claim(video(title, more), deps) };
}
const shown = (cal: ReturnType<typeof fakeCalendar>) => cal.events().map((e) => `${e.start?.date} ${e.summary}`).sort();

test("a clear trailer: two events, the second marked as expected", async () => {
  const { deps, click } = setup();
  const o = await click("Chaar Diwaari | Official Trailer", { id: "chaar_offic", description: "In cinemas 8 January 2027" });
  assert.equal(o.text, "Dibs on Chaar Diwaari: Fri 8 Jan 2027, theatres. OTT expected 5 Mar.");
  assert.deepEqual(shown(deps.cal), ["2027-01-08 Chaar Diwaari · Theatres", "2027-03-05 Chaar Diwaari · OTT (expected)"]);
  assert.equal(deps.store.data.pending.length, 0);
});

test("a date only TMDB knows is never passed off as the trailer's", async () => {
  const { click } = setup();
  const o = await click("Chaar Diwaari | Official Teaser", { description: "Coming soon" });
  assert.equal(o.text, "Dibs on Chaar Diwaari: Fri 8 Jan 2027, theatres. That date is TMDB's, the video gives none. OTT expected 5 Mar.");
});

test("six network calls or fewer, even the first time", async () => {
  const { deps, click } = setup();
  await deps.store.save({ settings: { calendarId: await deps.cal.makeCalendar() } });
  deps.cal.state.calls = 0;
  await click("Chaar Diwaari | Official Trailer");
  assert.ok(deps.cal.state.calls + deps.lookup.state.calls <= 6, `${deps.cal.state.calls} + ${deps.lookup.state.calls}`);
});

test("clicking twice, or the teaser and then the trailer, never makes two", async () => {
  const { deps, click } = setup();
  await click("Chaar Diwaari | Official Teaser", { id: "chaar_tease" });
  const second = await click("Chaar Diwaari | Official Trailer", { id: "chaar_offic" });
  const third = await click("Chaar Diwaari | Official Trailer", { id: "chaar_offic" });
  assert.equal(second.text, "You already have Chaar Diwaari: 8 Jan 2027.");
  assert.equal(third.text, second.text);
  assert.equal(deps.cal.events().length, 2);
  assert.equal(Object.keys(deps.store.data.list).length, 1);
});

test("two clicks for a film nobody has listed also make one", async () => {
  const { deps, click } = setup();
  await click("Ghar Wapsi 1947 | Teaser | In Cinemas January 2027", { id: "wapsi_tease" });
  const o = await click("Ghar Wapsi 1947 | Trailer | In Cinemas 15 January 2027", { id: "wapsi_trail" });
  assert.match(o.text, /moved from 1 Jan to 15 Jan 2027/);
  assert.equal(Object.keys(deps.store.data.list).length, 1);
  assert.deepEqual(shown(deps.cal), ["2027-01-15 Ghar Wapsi 1947 · Theatres", "2027-03-12 Ghar Wapsi 1947 · OTT (expected)"]);
});

test("an older teaser can't undo a newer trailer's date", async () => {
  const { deps, click } = setup();
  await click("Ghar Wapsi 1947 | Trailer | In Cinemas 15 January 2027", { id: "wapsi_trail" });
  await click("Ghar Wapsi 1947 | Teaser | In Cinemas 1 January 2027", { id: "wapsi_tease", published: "2026-09-01T10:00:00+05:30" });
  assert.deepEqual(shown(deps.cal)[0], "2027-01-15 Ghar Wapsi 1947 · Theatres");
});

test("a small film that reaches the database later keeps its one entry and its events", async () => {
  const { deps, db, click } = setup();
  await click("Ghar Wapsi 1947 | Teaser | In Cinemas 15 January 2027", { id: "wapsi_tease" });
  db.push(film({ tmdbId: 9, title: "Ghar Wapsi 1947", india: { theatre: "2027-01-15" } }));
  await click("Ghar Wapsi 1947 | Trailer", { id: "wapsi_trail" });
  assert.deepEqual(Object.keys(deps.store.data.list), ["movie:9"]);
  assert.equal(deps.cal.events().length, 2);
});

test("month only: on the 1st, and the message says it will move", async () => {
  const { deps, click } = setup();
  const o = await click("Ghar Wapsi 1947 | Teaser | In Cinemas August 2027");
  assert.equal(o.text, "Dibs on Ghar Wapsi 1947: 1 Aug 2027. Only the month is out, so this date will move.");
  assert.deepEqual(shown(deps.cal), ["2027-08-01 Ghar Wapsi 1947 · Aug 2027 (date not final)"]);
});

test("no date: on the waiting list, and the calendar isn't touched", async () => {
  const { deps, click } = setup();
  const o = await click("Raat Ki Rani | Teaser", { description: "Worldwide from Pongal, 2027" });
  assert.equal(o.text, "Raat Ki Rani has no date yet (Pongal, 2027). It's on your waiting list.");
  assert.equal(deps.cal.state.calls, 0);
  assert.equal(deps.store.data.list["movie:2"]?.state, "waiting");
});

test("songs and collections: nothing saved, nobody asked", async () => {
  const { deps, click } = setup();
  for (const title of ["Tum Ho (Lyrical) | Chaar Diwaari", "THE BEST UPCOMING MOVIES 2027 (Trailers)", "My cooking video"]) assert.equal((await click(title)).text, "This doesn't look like a trailer. Nothing saved.");
  assert.deepEqual([deps.cal.state.calls, deps.store.data.list, deps.store.data.pending], [0, {}, []]);
});

test("undo removes what the click made", async () => {
  const { deps, click } = setup();
  const o = await click("Chaar Diwaari | Official Trailer");
  await undoClaim(o.undo!, deps);
  assert.deepEqual([deps.cal.events(), deps.store.data.list], [[], {}]);
  const again = await click("Chaar Diwaari | Official Trailer"); // the ids were used before
  assert.match(again.text, /^Dibs on/);
  assert.equal(deps.cal.events().length, 2);
});

test("undo of a moved date puts the old one back", async () => {
  const { deps, click } = setup();
  await click("Ghar Wapsi 1947 | Teaser | In Cinemas 15 January 2027", { id: "wapsi_tease" });
  const o = await click("Ghar Wapsi 1947 | Trailer | In Cinemas 22 January 2027", { id: "wapsi_trail", published: "2026-12-28T10:00:00+05:30" });
  assert.match(o.text, /moved from 15 Jan to 22 Jan 2027/);
  await undoClaim(o.undo!, deps);
  assert.deepEqual(shown(deps.cal), ["2027-01-15 Ghar Wapsi 1947 · Theatres", "2027-03-12 Ghar Wapsi 1947 · OTT (expected)"]);
});

for (const [name, error, text] of [
  ["offline", new CalendarError(0, ""), "Couldn't reach Google Calendar. Your click is saved."],
  ["signed out", new Plain("Google sign-in expired. Click to reconnect.", "connect"), "Google sign-in expired. Click to reconnect. Your click is saved."],
] as const) {
  test(`${name}: a plain reason, and the click works later`, async () => {
    const { deps, click } = setup();
    deps.cal.state.down = error;
    const o = await click("Chaar Diwaari | Official Trailer");
    assert.deepEqual([o.text, o.tone], [text, "bad"]);
    assert.equal(deps.store.data.pending.length, 1);
    assert.deepEqual(deps.store.data.list, {});
    deps.cal.state.down = undefined;
    const { done, left } = await retryPending(deps);
    assert.deepEqual([done.length, left, deps.cal.events().length], [1, 0, 2]);
  });
}

test("the film database is down: nothing is guessed, and the click is kept", async () => {
  const { deps, click } = setup();
  deps.lookup.state.down = new Error("Couldn't reach TMDB.");
  assert.equal((await click("Chaar Diwaari | Trailer | In Cinemas 8 January 2027")).tone, "bad");
  assert.deepEqual([deps.store.data.pending.length, deps.cal.events().length], [1, 0]);
});

test("a crash between the two events leaves nothing double", async () => {
  const { deps, click } = setup();
  const put = deps.cal.put;
  let n = 0;
  deps.cal.put = async (c, e) => { if (++n === 2) throw new CalendarError(500, "backendError"); return put(c, e); };
  assert.equal((await click("Chaar Diwaari | Official Trailer")).tone, "bad");
  deps.cal.put = put;
  await retryPending(deps);
  assert.equal(deps.cal.events().length, 2);
});

test("an event the user moved or renamed is left alone", async () => {
  const { deps, db, click } = setup();
  await click("Chaar Diwaari | Official Trailer");
  const event = [...deps.cal.state.calendars.get("calendar-1")!.values()].find((e) => e.id === eventId("movie:1", "theatre"))!;
  event.start = { date: "2027-01-09" };
  db[0]!.india.theatre = "2027-01-22";
  const o = await click("Chaar Diwaari | Official Trailer");
  assert.match(o.text, /You changed this event yourself/);
  assert.equal(event.start.date, "2027-01-09");
});

test("notes the user wrote in the event survive a move", async () => {
  const { deps, db, click } = setup();
  await click("Chaar Diwaari | Official Trailer");
  const event = [...deps.cal.state.calendars.get("calendar-1")!.values()].find((e) => e.id === "dibsm1t")!;
  event.description += "\nGo with friends";
  db[0]!.india.theatre = "2027-01-22";
  await click("Chaar Diwaari | Official Trailer");
  assert.equal(event.start?.date, "2027-01-22");
  assert.match(event.description!, /Go with friends/);
});

test("an event deleted by hand comes back on a new click", async () => {
  const { deps, click } = setup();
  await click("Chaar Diwaari | Official Trailer");
  await deps.cal.remove("calendar-1", "dibsm1t");
  await click("Chaar Diwaari | Official Trailer");
  assert.equal(deps.cal.events().length, 2);
});

test("the whole Dibs calendar deleted: a new one is made", async () => {
  const { deps, click } = setup();
  await click("Raat Ki Rani | Trailer | In Cinemas 5 February 2027");
  deps.cal.state.calendars.clear();
  const o = await click("Chaar Diwaari | Official Trailer", { id: "video_bbbbb" });
  assert.equal(o.tone, "good", o.text);
  assert.equal(deps.store.data.settings.calendarId, "calendar-2");
  assert.equal(deps.cal.events().length, 2);
  await click("Raat Ki Rani | Trailer | In Cinemas 5 February 2027"); // its events went with the old calendar
  assert.deepEqual([deps.cal.events().length, deps.cal.state.made], [4, 2]);
});

test("event ids use only the letters Google allows, and never clash", () => {
  const ids = [eventId("movie:12345", "theatre"), eventId("movie:12345", "ott"), eventId("tv:678:s3", "premiere"), eventId("yt:aB3-_xyZ019", "theatre"), eventId("yt:ab3-_xyZ019", "theatre")];
  for (const id of ids) assert.match(id, /^[a-v0-9]{5,1024}$/);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids[0], "dibsm12345t");
});

test("settings from the test page carry over", () => {
  const d = migrate({ clientId: "c", tmdbKey: "k", calendarId: "cal", hint: "h", results: {} });
  assert.deepEqual([d.version, d.settings, d.list, d.pending, d.imports], [1, { clientId: "c", tmdbKey: "k", calendarId: "cal", hint: "h" }, {}, [], []]);
});
