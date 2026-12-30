// The import, one step at a time. Nothing is sent to TMDB and nothing is
// written before the button for it is pressed.
import { indianDay } from "../core/dates.ts";
import { sayDay, tmdbLink } from "../core/events.ts";
import { type Found, matchEvent, readEvent, type Row } from "../core/import.ts";
import { getToken, type Token } from "../google/auth.ts";
import type { GEvent } from "../google/calendar.ts";
import { type Main, mainCalendar, READ, WRITE } from "../google/main.ts";
import { alone, browserStore as store } from "../store/store.ts";
import { TmdbError, tmdb } from "../tmdb/client.ts";
import { applyImport, doneAlready, RANGE, undoImport, untouched } from "../work/import.ts";
import { ask, byId, h, link, saveFile } from "./dom.ts";
import { sayIfOld } from "./fresh.ts";

void sayIfOld();

const step = byId("step");
const status = byId("status");
const say = (...what: (Node | string)[]) => { status.replaceChildren(...what); status.hidden = !what.length; };

// Closing the page while events are being changed gets the browser's own warning first.
let writing = false;
addEventListener("beforeunload", (e) => { if (writing) e.preventDefault(); });
const guarded = async <T>(work: () => Promise<T>): Promise<T> => { writing = true; try { return await alone(work); } finally { writing = false; } };

// Both permissions live only in this page's memory. Closing it forgets them.
let tokens: Record<string, Token> = {};
async function calendar(scope: string): Promise<Main> {
  const held = tokens[scope];
  const slow = () => say("Google Calendar is busy. Dibs waits a moment and carries on by itself...");
  if (held && held.expiresAt - Date.now() > 60_000) return mainCalendar(held.value, slow);
  const { clientId, hint } = (await store.load()).settings;
  if (!clientId) throw new Error("Connect Google Calendar in Settings first.");
  tokens[scope] = await getToken({ clientId, silent: false, scope, ...(hint ? { hint } : {}) });
  return mainCalendar(tokens[scope].value, slow);
}

function button(text: string, work: () => Promise<void>, main = false) {
  const b = h("button", { ...(main ? { class: "main" } : {}), click: async () => {
    b.disabled = true;
    try { await work(); } catch (e) { say(e instanceof Error ? e.message : "Something went wrong."); }
    b.disabled = false;
  } }, text);
  return b;
}
const ticks = (box: HTMLElement) => [...box.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
const when = (e: Found) => sayDay(e.day);

async function start() {
  const { imports, settings } = await store.load();
  const last = imports.at(-1);
  step.replaceChildren(
    h("p", {}, "This finds the films and series you already have in your main calendar, adds them to your list, and adds details to those events."),
    h("ol", {},
      h("li", {}, "Google asks if Dibs may read your calendar. Dibs forgets that permission when you close this page."),
      h("li", {}, "You see which event titles would be looked up on TMDB, and untick any you don't want to send."),
      h("li", {}, "You see every match, and choose. Nothing is written until you press Apply."),
      h("li", {}, "Applying saves a backup first, and can be undone.")),
    h("p", { class: "soft" }, "It never changes a title, day, time, reminder, guest or your own text. Repeating events, birthdays, trips and events with guests or a video call are skipped."),
    h("div", { class: "bar" }, button("Read my calendar", read, true)),
    last ? h("div", {}, h("h2", {}, imports.length > 1 ? `Your last import, of ${imports.length} you can undo` : "Your last import"), h("p", {}, `${whenRun(last.at)}, ${many(last.events.length, "event")}.`), undoBar()) : "",
    settings.clientId ? takeBack() : "");
}

const many = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
const whenRun = (at: string) => `${sayDay(indianDay(at))} at ${new Date(at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`;

// Google remembers a yes until it is taken back, whether or not an import was finished.
const takeBack = () => h("div", {},
  h("h2", {}, "Take the wider permission back"),
  h("p", { class: "soft" }, "If you said yes to Google on this page, Dibs forgets that when you close it, but Google still remembers. This takes everything back at Google, then asks for the everyday permission again, which covers only the Dibs calendar."),
  h("div", { class: "bar" }, button("Take it back", async () => {
    tokens = {};
    const r = await ask<{ done: boolean; text: string }>({ do: "disconnect" });
    if (!r.done) return say(r.text);
    say("Taken back. ", (await ask({ do: "connect" })).text);
  })));

const undoBar = () => h("div", { class: "bar" },
  button("Undo that import", async () => {
    if (!confirm("Take back the last import? Your events go back to how they were, and titles it added leave your list.")) return;
    say("Undoing...");
    const main = await calendar(WRITE);
    const r = await guarded(() => undoImport(main, store));
    if (r.stopped) delete tokens[WRITE];
    await start();
    const more = (await store.load()).imports.length;
    say(`${many(r.restored, "event")} put back.`,
      r.stopped ? ` Not finished: ${r.stopped} Press "Undo that import" again to do the rest.` : more ? ` An earlier import is still in place. You can undo it below.` : " Nothing from an import is left in your calendar.",
      notes(r.notes));
  }),
  button("Save the backup as a file", async () => {
    const run = (await store.load()).imports.at(-1);
    if (run) saveFile(`dibs-import-backup-${run.at.slice(0, 10)}.json`, "application/json", JSON.stringify(run, null, 1));
  }),
  button("Delete the backup", async () => {
    if (!confirm("Delete the saved copies of your events? The import can't be undone after that.")) return;
    await alone(async () => store.save({ imports: (await store.load()).imports.slice(0, -1) }));
    await start();
    say("Backup deleted.");
  }));
const notes = (lines: string[]) => (lines.length ? h("ul", {}, ...lines.map((l) => h("li", {}, l))) : "");

async function read() {
  say("Waiting for Google...");
  const main = await calendar(READ);
  say("Reading your calendar...");
  const events = await main.list(...RANGE);
  const isDone = doneAlready((await store.load()).list);
  const done = events.filter(isDone).length;
  const found = events.filter((e) => !isDone(e)).map(readEvent).filter((f): f is Found => !!f);
  say();
  if (!found.length) return void step.replaceChildren(h("p", {}, `${events.length} events read. ${done ? `${done} are imported already, and there` : "There"} are no other films or series to look for.`));
  choose(events, found, done);
}

function choose(events: GEvent[], found: Found[], done: number) {
  const row = (f: Found) => h("label", { class: "pick" }, h("input", { type: "checkbox", checked: f.likely, value: f.event.id }), ` ${f.name}${f.season ? ` S${f.season}` : ""} `, h("span", { class: "soft" }, `${when(f)}${f.kind === "ticket" ? ", ticket" : ""}`));
  const [likely, rest] = [found.filter((f) => f.likely), found.filter((f) => !f.likely)];
  const box = h("div", {}, h("h2", {}, `Look like films or series (${likely.length})`), ...likely.map(row), rest.length ? h("details", {}, h("summary", {}, `Probably not, so not ticked (${rest.length})`), ...rest.map(row)) : "");
  step.replaceChildren(
    h("p", {}, `${events.length} events read. ${done ? `${done} are imported already. ` : ""}The names ticked here will be sent to TMDB, one search each. Untick anything private.`),
    box,
    h("div", { class: "bar" }, button("Look up the ticked names", async () => {
      const chosen = new Set(ticks(box).filter((t) => t.checked).map((t) => t.value));
      await lookUp(events, found.filter((f) => chosen.has(f.event.id)));
    }, true)));
}

async function lookUp(events: GEvent[], found: Found[], had: Row[] = []) {
  const { tmdbKey } = (await store.load()).settings;
  if (!tmdbKey) throw new Error("Add your TMDB key in Settings first.");
  const api = tmdb(tmdbKey, true);
  const rows: Row[] = [...had];
  const missed: Found[] = [];
  const queue = [...found];
  let reason = "";
  let inARow = 0;
  const worker = async () => {
    for (let f; (f = queue.shift()); ) {
      try {
        rows.push(await matchEvent(f, api));
        inARow = 0;
      } catch (e) {
        // One name that fails is set aside. A wrong key, or six failures in a row, means the rest would fail too.
        missed.push(f);
        reason = e instanceof Error ? e.message : "Something went wrong.";
        if ((e instanceof TmdbError && e.status === 401) || ++inARow >= 6) missed.push(...queue.splice(0));
      }
      say(`Looked up ${rows.length - had.length} of ${found.length}...`);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  if (missed.length && !rows.length) throw new Error(`${reason} Nothing could be looked up. Press the button to try again.`);
  if (missed.length) say(`${reason} ${missed.length} of ${found.length} names were not looked up. `, button("Look those up again", () => lookUp(events, missed, rows)));
  else say();
  table(events, rows.sort((a, b) => Number(b.sure) - Number(a.sure) || a.found.day.localeCompare(b.found.day)));
}

function table(events: GEvent[], rows: Row[]) {
  const matched = rows.filter((r) => r.work);
  const none = rows.filter((r) => !r.work);
  const line = (r: Row) => h("tr", {},
    h("td", {}, h("input", { type: "checkbox", checked: r.sure, value: r.found.event.id, "aria-label": `Import ${r.found.name}` })),
    h("td", {}, r.found.event.summary ?? "", h("div", { class: "soft" }, when(r.found))),
    h("td", {}, link(tmdbLink(r.work!.kind === "movie" ? `movie:${r.work!.tmdbId}` : `tv:${r.work!.tmdbId}${r.season ? `:s${r.season}` : ""}`), `${r.work!.title}${r.season ? ` S${r.season}` : ""}`), h("div", { class: "soft" }, r.work!.kind === "series" ? "Series" : "Film")),
    h("td", {}, r.why),
    h("td", {}, r.found.kind === "ticket" ? "A list entry. The ticket itself isn't changed" : "A list entry. In the event: details at the end of the description"));
  const body = h("tbody", {}, ...matched.map(line));
  const count = h("span", { class: "soft" });
  const apply = button("Apply", async () => {
    const chosen = new Set(ticks(body).filter((t) => t.checked).map((t) => t.value));
    if (!chosen.size) return say("Nothing is ticked.");
    const rows = matched.filter((r) => chosen.has(r.found.event.id));
    const tickets = rows.filter((r) => r.found.kind === "ticket").length;
    const typed = rows.length - tickets;
    if (!confirm(`${typed ? `Add details to ${many(typed, "event")} in your main calendar?` : "Add these to your list?"}${tickets ? ` ${many(tickets, "ticket")} will only go into your list.` : ""} A backup is saved first, and you can undo it.`)) return;
    await write(events, rows);
  }, true);
  const recount = () => { count.textContent = `${ticks(body).filter((t) => t.checked).length} of ${matched.length} ticked`; };
  body.addEventListener("change", recount);
  recount();
  step.replaceChildren(
    h("p", {}, "Ticked: the same name, and your event is within 14 days of a known release date. Check the rest yourself. Nothing has been written yet."),
    matched.length ? h("table", {}, h("thead", {}, h("tr", {}, ...["", "Your event", "Matched to", "Why", "What will be added"].map((t) => h("th", {}, t)))), body) : h("p", {}, "No matches."),
    none.length ? h("details", {}, h("summary", {}, `No film or series found (${none.length})`), ...none.map((r) => h("div", {}, r.found.event.summary ?? ""))) : "",
    h("div", { class: "bar" }, matched.length ? apply : "", count, button("Start again", start)));
}

const touched = new Set<string>(); // every event this page has changed, so the check afterwards leaves them out
async function write(events: GEvent[], rows: Row[], more = false) {
  // Tickets are only read, so they don't need the permission to write.
  const typed = rows.some((r) => r.found.kind === "typed");
  if (typed) say(more ? "Signing in again..." : "Google asks once more, because writing needs its own permission...");
  const main = await calendar(typed ? WRITE : READ);
  say("Saving a backup...");
  const r = await guarded(() => applyImport(rows, main, store, Date.now(), { more, progress: (n) => say(`${n} of ${rows.length} events done...`) }));
  if (r.stopped) tokens = {}; // it may be the sign-in that ended, so the rest starts with a new one
  for (const x of rows) if (x.found.kind === "typed" && !r.left.includes(x)) touched.add(x.found.event.id);
  say("Checking that nothing else changed...");
  // The events are written by now, so a check that fails must not hide what happened.
  const check = await main.list(...RANGE).then((after) => untouched(events, after, new Set([...touched, ...r.left.map((x) => x.found.event.id)])), () => null);
  step.replaceChildren(
    h("p", {}, `${many(r.done, "event")} now ${r.done === 1 ? "has" : "have"} details, and ${many(r.titles, "title")} went into your list.${r.tickets ? ` ${many(r.tickets, "ticket")} ${r.tickets === 1 ? "is" : "are"} noted there too. Gmail made those events, so Dibs leaves them as they are.` : ""}`),
    r.stopped ? h("div", { class: "bad" }, h("p", {}, `Not finished: ${r.stopped} ${many(r.left.length, "event")} left to do. Nothing is lost, and you can carry on from here.`), h("div", { class: "bar" }, button("Do the rest", () => write(events, r.left, true), true))) : "",
    r.listOnly.length ? h("div", {}, h("h2", {}, "In your list only"), h("p", {}, "Google didn't let Dibs change these events, so they stay as they were."), notes(r.listOnly)) : "",
    ...(check ? [h("p", {}, `Compared with before: ${check.same} other events are exactly the same${check.changed.length ? `, and ${check.changed.length} changed in the meantime:` : "."}`), notes(check.changed)] : [h("p", {}, "Google didn't answer when Dibs wanted to compare your other events with how they were before. Dibs never writes to those.")]),
    r.wrong.length ? h("div", { class: "bad" }, "These changed in a way they should not have. Undo the import and report it:", notes(r.wrong)) : "",
    r.skipped.length ? h("div", {}, h("h2", {}, "Skipped"), notes(r.skipped)) : "",
    undoBar(),
    takeBack());
  say();
}

await start();
