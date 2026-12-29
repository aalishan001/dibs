import { indianDay } from "../core/dates.ts";
import type { Candidate, Entry, Slot } from "../core/entry.ts";
import { MAIN } from "../core/import.ts";
import { languageName, nameOf, sayDay, SOURCE, tmdbLink } from "../core/events.ts";
import { plain } from "../core/titles.ts";
import { toBackup, toCsv } from "../store/backup.ts";
import type { Data } from "../store/store.ts";
import type { Summary } from "../work/sync.ts";
import { ask, byId, h, link, saveFile } from "./dom.ts";
import { sayIfOld } from "./fresh.ts";

type View = "Upcoming" | "Waiting" | "Needs a look" | "Out now" | "Watched" | "All";
const VIEWS: Record<View, (e: Entry) => boolean> = {
  Upcoming: (e) => e.state === "dated",
  Waiting: (e) => e.state === "waiting",
  "Needs a look": (e) => e.state === "look" || !!e.asks,
  "Out now": (e) => e.state === "out",
  Watched: (e) => e.state === "watched",
  All: () => true,
};
const SLOT: Record<Slot, string> = { theatre: "Theatres", ott: "OTT", premiere: "Streaming" };

void sayIfOld();
const today = indianDay(Date.now());
let view: View = "Upcoming";
let entries: Entry[] = [];
const opened = new Set<string>();
const status = byId("status");
const say = (...what: (Node | string)[]) => { status.replaceChildren(...what); status.hidden = !what.length; };

const daysOf = (e: Entry) => Object.values(e.dates).map((d) => d.day).sort();
const nextDay = (e: Entry) => daysOf(e).find((d) => d >= today) ?? daysOf(e).at(-1);
const pick = (id: string) => byId<HTMLSelectElement>(id).value;

function options(id: string, all: string, values: [string, string][]) {
  const s = byId<HTMLSelectElement>(id);
  const was = s.value;
  s.replaceChildren(h("option", { value: "" }, all), ...values.map(([v, name]) => h("option", { value: v }, name)));
  s.value = values.some(([v]) => v === was) ? was : "";
}

function draw() {
  const q = plain(byId<HTMLInputElement>("q").value);
  const [kind, where, platform, language, month] = ["kind", "where", "platform", "language", "month"].map(pick) as [string, string, string, string, string];
  byId("tabs").replaceChildren(...(Object.keys(VIEWS) as View[]).map((v) => h("button", { role: "tab", "aria-selected": String(v === view), click: () => { view = v; draw(); } }, `${v} ${entries.filter(VIEWS[v]).length}`)));
  const shown = entries
    .filter(VIEWS[view])
    .filter((e) => (!q || plain(e.title).includes(q)) && (!kind || e.kind === kind) && (!where || (where === "theatre" ? !!e.dates.theatre || e.where === "theatre" : e.where === "streaming" || !!e.dates.ott || !!e.dates.premiere)) && (!platform || e.platforms.includes(platform)) && (!language || e.language === language) && (!month || daysOf(e).some((d) => d.startsWith(month))))
    .sort((a, b) => (view === "Upcoming" || view === "Needs a look" ? (nextDay(a) ?? "9").localeCompare(nextDay(b) ?? "9") : (nextDay(b) ?? "").localeCompare(nextDay(a) ?? "")) || a.title.localeCompare(b.title));
  byId("list").replaceChildren(...(shown.length ? shown.map(row) : [h("li", {}, "", h("span", { class: "soft" }, entries.length ? "Nothing here." : "Nothing yet. Open a trailer on YouTube and press Dibs."))]));
}

function row(e: Entry): HTMLLIElement {
  const day = nextDay(e);
  const main = day ? Object.values(e.dates).find((d) => d.day === day)! : undefined;
  const tags = [
    ...(Object.entries(e.dates) as [Slot, Entry["dates"][Slot]][]).sort((a, b) => a[1]!.day.localeCompare(b[1]!.day)).map(([slot, d]) => d && `${SLOT[slot]}: ${d.precision === "month" ? `${sayDay(d.day, "month")}, date not final` : sayDay(d.day)}${d.status === "expected" ? ", expected" : d.status === "india-unconfirmed" ? ", India date not confirmed" : ""}`),
    ...e.platforms, languageName(e.language), e.kind === "series" ? "Series" : "", e.hint,
  ].filter((t): t is string => !!t);
  const open = opened.has(e.id) || (view === "Needs a look" && entries.filter(VIEWS["Needs a look"]).length < 4);
  return h("li", {},
    h("div", { class: "day" }, day ? (main!.precision === "month" ? sayDay(day, "month") : sayDay(day, "short")) : "No date", h("small", {}, day ? day.slice(0, 4) : "")),
    h("div", {},
      h("div", { class: "name" }, nameOf(e)),
      ...tags.map((t) => h("span", { class: "tag" }, t)),
      e.asks ? h("div", { class: "note" }, e.asks, " ", Object.values(e.events).some((r) => r.calendarId === MAIN && !r.kept) && h("button", { click: () => move(e) }, "Move my event"), " ", h("button", { click: () => run({ do: "accept", id: e.id }) }, "Keep my version")) : null,
      h("details", { open, toggle: (x) => void ((x.target as HTMLDetailsElement).open ? opened.add(e.id) : opened.delete(e.id)) }, h("summary", {}, "Change or see more"), more(e))));
}

function more(e: Entry): HTMLElement {
  const slot = h("select", { "aria-label": "Which date" }, ...(["theatre", "premiere", "ott"] as Slot[]).map((s) => h("option", { value: s }, SLOT[s] === "OTT" ? "OTT after theatres" : SLOT[s])));
  slot.value = e.where === "streaming" ? "premiere" : "theatre";
  const day = h("input", { type: "date", "aria-label": "Date" });
  const name = h("input", { type: "search", value: e.title, "aria-label": "Film or series to match" });
  const found = h("div", {});
  const search = async () => {
    found.replaceChildren("Searching...");
    const r = await ask<{ found?: Candidate[]; text?: string }>({ do: "search", name: name.value });
    found.replaceChildren(...(r.found?.length ? r.found.map((c) => h("div", { class: "bar" }, h("button", { click: () => run({ do: "match", id: e.id, to: c }) }, "This one"), `${c.title} (${c.day?.slice(0, 4) ?? "no date"}), ${c.kind === "series" ? "series" : "film"}, ${languageName(c.language)}`)) : [r.text ?? "Nothing found."]));
  };
  const video = e.videos.at(-1);
  return h("div", {},
    h("div", { class: "bar" }, slot, day, h("button", { click: () => day.value ? run({ do: "date", id: e.id, slot: slot.value as Slot, day: day.value }) : day.focus() }, "Set date")),
    h("div", { class: "bar" },
      e.state === "watched" ? h("button", { click: () => run({ do: "unwatch", id: e.id }) }, "Not watched") : h("button", { click: () => run({ do: "watched", id: e.id }) }, "Mark watched"),
      e.state === "dropped" ? h("button", { click: () => run({ do: "restore", id: e.id }) }, "Bring back") : h("button", { click: () => run({ do: "drop", id: e.id }) }, "Drop it"),
      h("button", { click: () => { if (confirm(`Remove ${nameOf(e)} from the list and the Dibs calendar? This can't be undone.`)) void run({ do: "remove", id: e.id }); } }, "Remove"),
      link(video && `https://www.youtube.com/watch?v=${encodeURIComponent(video)}`, "Trailer"),
      ...(Object.entries(e.events) as [Slot, { link?: string }][]).map(([s, r]) => link(r.link, `${SLOT[s]} event`)),
      link(tmdbLink(e.id), "TMDB")),
    h("div", { class: "bar" }, "Wrong film?", name, h("button", { click: search }, "Search")), found,
    h("ul", { class: "soft" }, ...(Object.entries(e.dates) as [Slot, Entry["dates"][Slot]][]).map(([s, d]) => h("li", {}, `${SLOT[s]} date from ${SOURCE[d!.source]}, checked ${sayDay(d!.checkedAt.slice(0, 10) || d!.day)}`)), ...e.history.slice(-8).reverse().map((x) => h("li", {}, `${x.at ? sayDay(indianDay(x.at)) : ""}: ${x.what}`))));
}

// An imported event is in the user's own calendar, so Google asks for a wider permission each time.
async function move(e: Entry) {
  if (!confirm(`Move your own calendar event for ${nameOf(e)} to the new date? Google will ask for permission to change your main calendar.`)) return;
  say("Working...");
  say((await ask({ do: "move", id: e.id })).text);
}

async function run(action: object) {
  say("Working...");
  say((await ask({ do: "act", action })).text);
}

async function load() {
  const { list = {}, pending = [] } = (await chrome.storage.local.get(["list", "pending"])) as Partial<Data>;
  entries = Object.values(list);
  const has = <T,>(values: T[]) => [...new Set(values)].sort();
  options("kind", "Movies and series", [["movie", "Movies"], ["series", "Series"]]);
  options("where", "Anywhere", [["theatre", "Theatres"], ["streaming", "Streaming"]]);
  options("platform", "Any platform", has(entries.flatMap((e) => e.platforms)).map((p) => [p, p]));
  options("language", "Any language", has(entries.flatMap((e) => (e.language ? [e.language] : []))).map((l) => [l, languageName(l)]));
  options("month", "Any month", has(entries.flatMap(daysOf).map((d) => d.slice(0, 7))).map((m) => [m, sayDay(`${m}-01`, "month")]));
  draw();
  if (pending.length && status.hidden) {
    say(`${pending.length} saved ${pending.length === 1 ? "click hasn't" : "clicks haven't"} gone through: ${pending.at(-1)!.why} `, h("button", { click: async () => { say("Trying again..."); const r = await ask<{ done?: { text: string }[]; left?: number; text?: string }>({ do: "retry" }); say(r.text ?? (r.left ? `${r.left} still waiting. ${((await chrome.storage.local.get("pending")).pending as Data["pending"])[0]?.why ?? ""}` : "All of them went through.")); } }, "Try again"));
  }
}

async function sync() {
  const b = byId<HTMLButtonElement>("sync");
  if (b.disabled) return;
  b.disabled = true;
  say("Syncing...");
  const s = await ask<Summary>({ do: "sync" });
  const lines = [...(s.set ?? []), ...(s.moved ?? []).map((m) => `Moved: ${m}`), ...(s.asks ?? []), ...(s.failed ?? [])];
  say(s.text, lines.length ? h("ul", {}, ...lines.map((l) => h("li", {}, l))) : "");
  b.disabled = false;
}

for (const id of ["q", "kind", "where", "platform", "language", "month"]) byId(id).addEventListener("input", draw);
byId("sync").onclick = sync;
byId("backup").onclick = async () => {
  const { list = {}, settings = {} } = (await chrome.storage.local.get(["list", "settings"])) as Partial<Data>;
  saveFile(`dibs-backup-${today}.json`, "application/json", toBackup(list, settings.calendarId, new Date().toISOString()));
};
byId("csv").onclick = async () => saveFile(`dibs-${today}.csv`, "text/csv", toCsv((((await chrome.storage.local.get("list")).list ?? {}) as Data["list"])));
byId("restore").onclick = () => byId("file").click();
byId<HTMLInputElement>("file").onchange = async (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (file) say((await ask({ do: "restore", text: await file.text() })).text);
};
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.list || changes.pending)) void load();
  const p = changes.progress?.newValue as { done: number; all: number } | undefined;
  if (area === "session" && p) say(`Syncing ${p.done} of ${p.all}...`);
});

const q = /^#q=(.*)$/.exec(location.hash)?.[1];
if (q) { byId<HTMLInputElement>("q").value = decodeURIComponent(q); view = "All"; }
await load();
if (location.hash === "#sync") { history.replaceState(null, "", "list.html"); void sync(); }
