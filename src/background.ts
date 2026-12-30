import { readVideo } from "./core/brain.ts";
import { indianDay } from "./core/dates.ts";
import type { Candidate } from "./core/entry.ts";
import type { Lookup } from "./core/match.ts";
import { Plain } from "./core/plain.ts";
import { forgetToken, freshToken, getToken, revoke } from "./google/auth.ts";
import { CalendarError, googleCalendar, openCalendar } from "./google/calendar.ts";
import { mainCalendar, WRITE } from "./google/main.ts";
import { fromBackup, fromEvents } from "./store/backup.ts";
import { alone, browserStore as store } from "./store/store.ts";
import { openTmdb, tmdb } from "./tmdb/client.ts";
import { cleanVideo } from "./video.ts";
import { act, type Action } from "./work/actions.ts";
import { claim, type Deps, type Outcome, retryPending, type Undo, undoClaim } from "./work/click.ts";
import { moveOwn } from "./work/import.ts";
import { forgetOld, sync } from "./work/sync.ts";

// Keep the keys and the list away from the script that runs on YouTube.
chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

const films = async () => {
  const { tmdbKey } = (await store.load()).settings;
  if (!tmdbKey) throw new Plain("Add your TMDB key in Settings first.", "settings");
  return tmdb(tmdbKey);
};
const lookup: Lookup = { search: async (...a) => (await films()).search(...a), details: async (c) => (await films()).details(c) };

// The look-up starts when the mouse goes down on the button, a moment before the click counts. The click
// then picks up the same answers. They are shared for 15 seconds, and one that failed is asked for again.
const asked = new Map<string, Promise<unknown>>();
function once<T>(what: unknown[], work: () => Promise<T>): Promise<T> {
  const key = JSON.stringify(what);
  let answer = asked.get(key) as Promise<T> | undefined;
  if (!answer) {
    answer = work();
    asked.set(key, answer);
    answer.catch(() => asked.delete(key));
    setTimeout(() => asked.delete(key), 15_000);
  }
  return answer.then((v) => structuredClone(v));
}
const shared: Lookup = { search: (...a) => once(a, () => lookup.search(...a)), details: (c) => once([c.kind, c.tmdbId], () => lookup.details(c)) };

const cal = googleCalendar(async () => freshToken((await store.load()).settings), forgetToken);
const deps: Deps = { now: Date.now, lookup, cal, store };

type Reply = { text: string; tone?: Outcome["tone"]; undo?: boolean; act?: Outcome["act"] };
const session = async <T>(key: string) => (await chrome.storage.session.get(key))[key] as T | undefined;

// Gets the sign-in and the connections ready: when the mouse reaches the button, or at the latest
// at the click, while TMDB is answering. Nothing about the video is sent.
let readyAt = 0;
async function getReady(early: boolean): Promise<void> {
  if (Date.now() - readyAt < 60_000) return;
  readyAt = Date.now();
  const { settings } = await store.load();
  if (!settings.tmdbKey || !settings.clientId) return;
  if (early) void openTmdb().catch(() => {});
  const token = await freshToken(settings);
  if (settings.calendarId) await openCalendar(token, settings.calendarId);
}

// How long the last click spent on each side, until the page says how long all of it took.
let spent: { films: number; google: number } | undefined;

async function onClaim(raw: unknown): Promise<Reply> {
  const start = performance.now();
  let films = 0;
  const timed = async <T>(work: Promise<T>) => { const r = await work; films = performance.now() - start; return r; };
  const video = cleanVideo(raw);
  if (!video) return { text: "Couldn't read this video. Reload the page and try again.", tone: "bad" };
  void getReady(false).catch(() => {}); // the click itself says what is wrong
  const { undo, ...rest } = await alone(() => claim(video, { ...deps, lookup: { search: (...a) => timed(shared.search(...a)), details: (c) => timed(shared.details(c)) } }));
  spent = rest.tone === "good" ? { films, google: performance.now() - start - films } : undefined;
  await chrome.storage.session.set({ undo: undo ?? null });
  // It works again, so try the clicks that didn't get through before.
  if (rest.tone !== "bad") void alone(async () => { if ((await store.load()).pending.length) await retryPending(deps); });
  return { ...rest, ...(undo ? { undo: true } : {}) };
}

async function onTook(working: number, total: number): Promise<void> {
  const row = spent && [working, total, spent.films, spent.google].map(Math.round);
  spent = undefined;
  if (!row?.every((n) => n >= 0 && n < 120_000)) return;
  const { clicks = [] } = await chrome.storage.local.get("clicks");
  await chrome.storage.local.set({ clicks: [...(clicks as number[][]), row].slice(-200) });
}

async function connect(): Promise<Reply> {
  const { settings } = await store.load();
  if (!settings.clientId) return { text: "Add your Google client id in Settings first.", act: "settings" };
  await getToken({ clientId: settings.clientId, silent: false, ...(settings.hint ? { hint: settings.hint } : {}) });
  return alone(async () => {
    const { settings: now, list } = await store.load();
    // Asking for any calendar proves that signing in worked. A new one is made
    // only when the first event needs it, so a backup can be restored first.
    await cal.hasCalendar(now.calendarId ?? "dibs-check").catch((e) => { if (!(e instanceof CalendarError) || e.status !== 403 || e.message.startsWith("Turn on")) throw e; });
    const { done } = await retryPending(deps);
    if (!now.calendarId && !Object.keys(list).length && !done.length) return { text: "Connected to Google Calendar. If you used Dibs before, restore your backup from the list now.", tone: "good" as const };
    return { text: done.length ? `Connected. ${done.length === 1 ? done[0]!.text : `${done.length} saved clicks went through.`}` : "Connected to Google Calendar.", tone: "good" as const };
  });
}

const open = (page: string) => chrome.tabs.create({ url: chrome.runtime.getURL(page) });

type Message =
  | { do: "claim"; video: unknown }
  | { do: "soon" }
  | { do: "look"; video: unknown }
  | { do: "took"; working: number; total: number }
  | { do: "undo" | "connect" | "disconnect" | "settings" | "sync" | "retry" | "rebuild" }
  | { do: "act"; action: Action }
  | { do: "move"; id: string }
  | { do: "search"; name: string }
  | { do: "restore"; text: string };

async function answer(m: Message, fromPage: boolean): Promise<unknown> {
  // The script on YouTube may only ask for these. The rest belongs to our own pages.
  if (m.do === "claim") return onClaim(m.video);
  if (m.do === "soon") return getReady(true).catch(() => {});
  if (m.do === "look") {
    // Only reads. If the mouse is dragged away, nothing comes of it, and if it fails, the click says why.
    const video = cleanVideo(m.video);
    if (video) void readVideo(video, shared, Date.now()).catch(() => {});
    return getReady(false).catch(() => {});
  }
  if (m.do === "took") return onTook(Number(m.working), Number(m.total));
  if (m.do === "connect") return connect();
  if (m.do === "settings") return void (await open("settings.html"));
  if (m.do === "undo") {
    const undo = await session<Undo>("undo");
    await chrome.storage.session.remove("undo");
    return undo ? alone(() => undoClaim(undo, deps)) : { text: "Too late to undo. You can still change it in your list." };
  }
  if (!fromPage) return { text: "Not allowed." };
  if (m.do === "disconnect") {
    const done = await revoke((await store.load()).settings);
    return { done, text: done ? "Disconnected. Your calendar and list stay as they are." : "Dibs has forgotten your sign-in, but couldn't tell Google. To take the permission back there too, remove Dibs at myaccount.google.com/connections." };
  }
  if (m.do === "sync") return alone(() => sync(deps, (done, all) => void chrome.storage.session.set({ progress: { done, all } }))).finally(() => chrome.storage.session.remove("progress"));
  if (m.do === "retry") return alone(() => retryPending(deps));
  if (m.do === "act") return { text: await alone(() => act(m.action, deps)) };
  if (m.do === "move") {
    const { clientId, hint } = (await store.load()).settings;
    if (!clientId) throw new Plain("Connect Google Calendar in Settings first.", "settings");
    // The wider permission, for this one change. It is used here and then forgotten.
    const token = await getToken({ clientId, silent: false, scope: WRITE, ...(hint ? { hint } : {}) });
    return alone(async () => {
      const { list } = await store.load();
      const text = await moveOwn(list, m.id, mainCalendar(token.value), Date.now());
      await store.save({ list });
      return { text };
    });
  }
  if (m.do === "search") return { found: (await lookup.search(m.name, "any")).slice(0, 8) satisfies Candidate[] };
  if (m.do === "restore") {
    const back = fromBackup(m.text);
    return alone(async () => {
      const { list, settings } = await store.load();
      // What is in the list now wins over the file.
      await store.save({ list: { ...back.list, ...list }, settings: { ...settings, ...(settings.calendarId || !back.calendarId ? {} : { calendarId: back.calendarId }) } });
      return { text: `${Object.keys(back.list).length} titles restored${back.skipped ? `, ${back.skipped} skipped because they were damaged` : ""}.` };
    });
  }
  if (m.do === "rebuild") {
    return alone(async () => {
      const { list, settings } = await store.load();
      if (!settings.calendarId) return { text: "There is no Dibs calendar yet." };
      const found = fromEvents(await cal.all(settings.calendarId), settings.calendarId, new Date().toISOString());
      await store.save({ list: { ...found, ...list } });
      const added = Object.keys(found).filter((id) => !list[id]).length;
      return { text: `${added} ${added === 1 ? "title" : "titles"} brought back from the calendar.` };
    });
  }
}

chrome.runtime.onMessage.addListener((message: Message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || typeof message?.do !== "string") return;
  const fromPage = !!sender.url?.startsWith(chrome.runtime.getURL(""));
  answer(message, fromPage).then(reply, (e) => reply({ text: e instanceof Error ? e.message : "Something went wrong.", tone: "bad", ...(e instanceof Plain && e.act ? { act: e.act } : {}) }));
  return true; // the reply comes later
});

// The toolbar icon and its shortcut: press the button on a video, open the list anywhere else.
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id || !tab.url?.startsWith("https://www.youtube.com/watch")) return void open("list.html");
  const target = { tabId: tab.id };
  const press = () => chrome.tabs.sendMessage(tab.id!, "press");
  try {
    await press();
  } catch {
    // This tab was open before Dibs was installed or updated, so its scripts aren't there yet.
    await chrome.scripting.executeScript({ target, world: "MAIN", files: ["reader.js"] });
    await chrome.scripting.executeScript({ target, files: ["youtube.js"] });
    await press();
  }
});

// TMDB lets its details be kept for 6 months. Sync refreshes them. This forgets the ones it didn't get to.
chrome.runtime.onStartup.addListener(() => void alone(async () => {
  const { list } = await store.load();
  if (forgetOld(list, indianDay(Date.now()))) await store.save({ list });
}));

const MENU: Record<string, [string, string]> = { list: ["Open my list", "list.html"], sync: ["Sync now", "list.html#sync"], import: ["Import from my calendar", "import.html"], settings: ["Settings", "settings.html"] };
chrome.runtime.onInstalled.addListener(({ reason }) => {
  chrome.contextMenus.removeAll(() => {
    for (const [id, [title]] of Object.entries(MENU)) chrome.contextMenus.create({ id, title, contexts: ["action"] });
  });
  if (reason === "install") void open("settings.html");
  void chrome.storage.local.remove("times"); // clicks timed by an older version, which left parts out
});
chrome.contextMenus.onClicked.addListener((info) => { const item = MENU[String(info.menuItemId)]; if (item) void open(item[1]); });
chrome.commands.onCommand.addListener((name) => { const item = MENU[name]; if (item) void open(item[1]); });
chrome.omnibox.setDefaultSuggestion({ description: "Open my Dibs list" });
chrome.omnibox.onInputEntered.addListener((text) => void open(`list.html#q=${encodeURIComponent(text.slice(0, 100))}`));
