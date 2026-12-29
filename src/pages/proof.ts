import type { Read } from "../background.ts";
import { getToken, savedToken } from "../google/auth.ts";
import { call, CalendarError, ensureCalendar, eventBody } from "../google/calendar.ts";
import { findFilm } from "../tmdb/client.ts";

type Result = { ok: boolean; detail: string; at: string };
type Saved = { clientId?: string; tmdbKey?: string; calendarId?: string; hint?: string; results?: Record<string, Result> };

const EVENT_ID = "dibsproof0t";
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const saved = () => chrome.storage.local.get(null) as Promise<Saved>;
const why = (e: unknown, max = 600) => String(e instanceof Error ? e.message : e).slice(0, max);

async function record(name: string, ok: boolean, detail: string) {
  const { results = {} } = await saved();
  results[name] = { ok, detail, at: new Date().toISOString() };
  await chrome.storage.local.set({ results });
  await show();
}

async function step(name: string, work: () => Promise<string>) {
  try {
    await record(name, true, await work());
  } catch (e) {
    await record(name, false, why(e));
  }
}

async function lines(): Promise<string[]> {
  const { results = {} } = await saved();
  const { reads = [] } = await chrome.storage.session.get("reads");
  return [
    ...Object.entries(results).map(([name, r]) => `${r.ok ? "PASS" : "FAIL"} ${name}: ${r.detail}`),
    ...(reads as Read[]).map((r) => {
      const v = r.video;
      if (!v) return `FAIL video from the ${r.from}: ${r.error}`;
      const right = v.id === v.addressId;
      return `${right ? "PASS" : "FAIL"} video from the ${r.from}: "${v.title}", ${v.channel}, published ${v.published}, description ${v.description.length} characters, ${r.ms} ms, ${right ? "matches" : "DOES NOT match"} the address bar`;
    }),
  ];
}

async function show() {
  const items = (await lines()).map((text) => {
    const li = document.createElement("li");
    li.textContent = text;
    return li;
  });
  el("results").replaceChildren(...items);
}

async function token(): Promise<string> {
  const t = await savedToken();
  if (!t) throw new Error("not signed in: press button 1 first");
  return t.value;
}

async function clientId(): Promise<string> {
  const { clientId } = await saved();
  if (!clientId) throw new Error("no Google client id saved");
  return clientId;
}

// Tries the plainest way first and says which one worked.
async function renewSilently(): Promise<string> {
  const id = await clientId();
  const { hint } = await saved();
  let windows = 0;
  const count = () => void windows++;
  chrome.windows.onCreated.addListener(count);
  const failed: string[] = [];
  try {
    for (const useHint of hint ? [false, true] : [false]) {
      for (const patient of [false, true]) {
        const way = `${patient ? "waiting for scripts" : "plain"}, ${useHint ? "with" : "without"} account hint`;
        const start = performance.now();
        try {
          await getToken({ clientId: id, silent: true, patient, ...(useHint ? { hint: hint! } : {}) });
          const ms = Math.round(performance.now() - start);
          if (windows) throw new Error(`renewed, but ${windows} window(s) opened`);
          return `renewed in ${ms} ms, no window opened (${way})${failed.length ? `. Failed first: ${failed.join("; ")}` : ""}`;
        } catch (e) {
          failed.push(`${way}: ${why(e, 60)}`);
        }
      }
    }
  } finally {
    chrome.windows.onCreated.removeListener(count);
  }
  throw new Error(`windows opened: ${windows}. Tried: ${failed.join("; ")}`);
}

async function status(token: string, path: string): Promise<number> {
  try {
    await call(token, "GET", path);
    return 200;
  } catch (e) {
    if (e instanceof CalendarError) return e.status;
    throw e;
  }
}

async function makeCalendarAndEvent(): Promise<string> {
  const t = await token();
  const calendar = await ensureCalendar(t, (await saved()).calendarId);
  await chrome.storage.local.set({ calendarId: calendar.id });
  const events = `/calendars/${encodeURIComponent(calendar.id)}/events`;
  const body = eventBody({
    id: EVENT_ID,
    title: "Dibs test · Theatres",
    day: "2027-01-15",
    description: "A test event made by the Dibs proof page.",
    hidden: { dibs: "proof", type: "theatre", v: "1" },
  });
  type Made = { creator?: { email?: string } };
  let made: Made;
  try {
    made = await call<Made>(t, "POST", events, body);
  } catch (e) {
    if (!(e instanceof CalendarError) || e.status !== 409) throw e;
    made = await call<Made>(t, "PUT", `${events}/${EVENT_ID}`, body); // it was there already, or was deleted earlier
  }
  // Helps a silent renewal pick the right account. Stays in this browser and is never shown.
  if (made.creator?.email) await chrome.storage.local.set({ hint: made.creator.email });

  let second = 200;
  try {
    await call(t, "POST", events, body);
  } catch (e) {
    if (!(e instanceof CalendarError)) throw e;
    second = e.status;
  }
  // Asks only for a field with nothing personal in it. It should be refused anyway.
  const main = await status(t, "/calendars/primary/events?maxResults=1&fields=kind");
  if (second !== 409) throw new Error(`a second event with the same id was not refused (answer ${second})`);
  if (main === 200) throw new Error("the narrow permission could read the main calendar, which it should not");
  return `${calendar.made ? "made" : "found"} the Dibs calendar and wrote one event; a duplicate was refused (409); the main calendar is closed to us (${main})`;
}

async function lookUpFilm(): Promise<string> {
  const { tmdbKey } = await saved();
  if (!tmdbKey) throw new Error("no TMDB token saved");
  const start = performance.now();
  const film = await findFilm(tmdbKey, el<HTMLInputElement>("film").value);
  if (!film) throw new Error("TMDB found no such film");
  const theatres = film.india.find((d) => d.type === 3)?.day ?? "none";
  return `${film.title} (${film.language}), India theatre date ${theatres}, streaming in India: ${film.platforms.join(", ") || "none listed"}, ${film.trailers.length} YouTube trailers listed, ${Math.round(performance.now() - start)} ms for 2 calls`;
}

let checking = false;
async function watchExpiry() {
  const t = await savedToken();
  const { results = {}, calendarId } = await saved();
  if (!t) return void (el("wait").textContent = "Not signed in.");
  const left = t.expiresAt - Date.now();
  if (results["renewal after a real expiry"]?.ok) return void (el("wait").textContent = "Expiry test done.");
  if (left > 0) return void (el("wait").textContent = `Signed in. This sign-in runs out in ${Math.ceil(left / 60_000)} minutes.`);
  if (checking || !calendarId) return;
  checking = true;
  try {
    const path = `/calendars/${encodeURIComponent(calendarId)}`;
    const old = await status(t.value, path);
    if (old === 200) return void (el("wait").textContent = "Past its time, but Google still accepts it. Checking again shortly.");
    await step("renewal after a real expiry", async () => {
      if (old !== 401) throw new Error(`expected 401 for the old sign-in, got ${old}`);
      const how = await renewSilently();
      const now = await status(await token(), path);
      if (now !== 200) throw new Error(`renewed, but the calendar answered ${now}`);
      return `the old sign-in was refused (401); ${how}; the calendar works again (200)`;
    });
  } finally {
    checking = false;
  }
}

el("redirect").textContent = chrome.identity.getRedirectURL();
for (const id of ["clientId", "tmdbKey"] as const) el<HTMLInputElement>(id).value = (await saved())[id] ?? "";
el("save").onclick = async () => {
  await chrome.storage.local.set({
    clientId: el<HTMLInputElement>("clientId").value.trim(),
    tmdbKey: el<HTMLInputElement>("tmdbKey").value.trim(),
  });
  el("saved").textContent = "Saved.";
};
el("signIn").onclick = () =>
  step("sign-in", async () => {
    const t = await getToken({ clientId: await clientId(), silent: false });
    return `signed in; lasts ${Math.round((t.expiresAt - Date.now()) / 60_000)} minutes`;
  }).then(watchExpiry);
el("calendar").onclick = () => step("calendar", makeCalendarAndEvent);
el("renew").onclick = () => step("renewal before expiry", renewSilently);
el("tmdb").onclick = () => step("TMDB", lookUpFilm);
el("copy").onclick = async () => navigator.clipboard.writeText((await lines()).join("\n"));
el("cleanup").onclick = () =>
  step("clean-up", async () => {
    const { calendarId } = await saved();
    if (!calendarId) throw new Error("no calendar made yet");
    await call(await token(), "DELETE", `/calendars/${encodeURIComponent(calendarId)}/events/${EVENT_ID}`);
    return "test event removed";
  });
chrome.storage.session.onChanged.addListener(show);
setInterval(watchExpiry, 30_000);
await show();
await watchExpiry();
