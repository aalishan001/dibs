// The import, and starting again after an uninstall, in a second Brave of their
// own. The calendar and every event in it are made up.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, dist, expectedId, must, shots, start } from "./setup.ts";

// Runs inside the page: a made-up main calendar, sign-in and film database.
function standIns() {
  const w = window as any;
  const timed = (day: string) => ({ start: { dateTime: `${day}T19:00:00+05:30` }, end: { dateTime: `${day}T20:00:00+05:30` } });
  const allDay = (day: string, next: string) => ({ start: { date: day }, end: { date: next } });
  const base = { status: "confirmed", updated: "2026-12-01T00:00:00Z", eventType: "default" };
  const events: any[] = (w.events = [
    { ...base, id: "a", summary: "CHAAR DIWAARI MOVIE", ...allDay("2027-01-08", "2027-01-09") },
    { ...base, id: "b", summary: "Movie: Purani Haveli", eventType: "fromGmail", location: "Made Up Cinema", ...timed("2026-06-14") },
    { ...base, id: "c", summary: "Dentist", ...timed("2027-01-08") },
    { ...base, id: "d", summary: "Milan", ...timed("2027-01-12") },
    { ...base, id: "e", summary: "Milan", recurrence: ["RRULE:FREQ=YEARLY"], ...allDay("2027-03-01", "2027-03-02") },
    { ...base, id: "f", summary: "<img src=x onerror=\"window.hacked=1\"> film", ...allDay("2027-02-01", "2027-02-02") },
  ]);
  w.before = JSON.stringify(events);
  w.asked = [] as string[];
  w.searched = [] as string[];
  const films: Record<number, any> = { 1: ["Chaar Diwaari", "2027-01-08"], 2: ["Purani Haveli", "2026-06-12"], 3: ["Milan", "2011-02-02"], 4: ["Dentist", "2027-01-08"] };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  chrome.identity.launchWebAuthFlow = (async ({ url }: { url: string }) => {
    const q = new URL(url).searchParams;
    w.asked.push(q.get("scope"));
    w.signedOut = false;
    return `${q.get("redirect_uri")}#access_token=made-up&expires_in=3599&scope=${encodeURIComponent(q.get("scope")!)}&state=${q.get("state")}`;
  }) as any;
  w.confirm = () => true;
  w.fetch = async (input: string, init: any = {}) => {
    const url = new URL(input);
    if (url.pathname.startsWith("/3/search/")) {
      const name = url.searchParams.get("query")!;
      w.searched.push(name);
      return json(200, { results: Object.entries(films).filter(([, f]) => f[0].toLowerCase() === name.toLowerCase()).map(([id, f]) => ({ id: Number(id), media_type: "movie", title: f[0], release_date: f[1], original_language: "hi" })) });
    }
    if (url.host === "api.themoviedb.org") {
      const [title, day] = films[Number(url.pathname.split("/").at(-1))]!;
      return json(200, { id: Number(url.pathname.split("/").at(-1)), title, original_language: "hi", release_date: day, genres: [{ name: "Drama" }], release_dates: { results: [{ iso_3166_1: "IN", release_dates: [{ type: 3, release_date: `${day}T00:00:00Z` }] }] } });
    }
    const id = url.pathname.split("/events/")[1];
    if (!id) return json(200, { items: events });
    const e = events.find((x) => x.id === id);
    if (init.method === "PATCH") {
      const no = (status: number, reason: string) => json(status, { error: { errors: [{ reason }] } });
      const t = w.trouble ?? {};
      if (t.refuse === id) return no(403, "forbiddenForNonOrganizer");
      if (t.busy > 0) return t.busy--, no(403, "rateLimitExceeded");
      if (t.ends !== undefined && t.ends-- <= 0) w.signedOut = true;
      if (w.signedOut) return no(401, "authError"); // until someone signs in again
      const { extendedProperties, ...rest } = JSON.parse(init.body);
      if (e.eventType === "fromGmail" && Object.keys(rest).length) return json(400, { error: { errors: [{ reason: "eventTypeRestriction" }] } });
      const hidden = { ...e.extendedProperties?.private, ...extendedProperties.private };
      for (const k of Object.keys(hidden)) if (hidden[k] === null) delete hidden[k];
      Object.assign(e, rest, { extendedProperties: { private: hidden }, updated: new Date().toISOString() });
    }
    return json(200, e);
  };
}

const { brave, id } = await start();
try {
  const setUp = `chrome.storage.local.set({ version: 1, settings: { clientId: "made-up", tmdbKey: "made-up", calendarId: "made-up-calendar" } }).then(() => 1)`;
  const page = await brave.open(`chrome-extension://${id}/import.html`);
  const press = (text: string) => page.run(`[...document.querySelectorAll("button")].find((b) => b.textContent === ${JSON.stringify(text)}).click()`);
  const shows = (text: string, what: string) => page.until(`document.body.innerText.includes(${JSON.stringify(text)})`, what, 8000);

  await check("settings saved by the first test version carry over", async () => {
    const list = await brave.open(`chrome-extension://${id}/list.html`);
    await list.until("document.body.innerText.includes('Nothing yet')", "the list page");
    await list.until("chrome.storage.local.get('version').then((s) => s.version === 1)", "the first start to finish");
    await list.run(`chrome.storage.local.clear().then(() => chrome.storage.local.set({ clientId: "old-client", tmdbKey: "old-key", calendarId: "old-calendar" })).then(() => 1)`);
    const settings = await brave.open(`chrome-extension://${id}/settings.html`);
    const fields = await settings.until(`(() => { const v = ["clientId", "tmdbKey", "calendarId"].map((f) => document.getElementById(f).value); return v[0] && v.join(); })()`, "the fields to be filled in");
    must(fields === "old-client,old-key,old-calendar", fields);
    return "both keys and the calendar's id";
  });
  await check("import: shows what would be looked up, and sends only that", async () => {
    await shows("Read my calendar", "the first step");
    await page.run(setUp);
    await page.run(`(${standIns})()`);
    await press("Read my calendar");
    await shows("Look like films or series", "the names");
    const ticked = await page.run(`[...document.querySelectorAll("label.pick")].filter((l) => l.querySelector("input").checked).map((l) => l.innerText.trim())`);
    must(!ticked.some((t: string) => t.startsWith("Dentist")), "the dentist is ticked");
    must((await page.run("searched.length")) === 0, "something was sent before the button was pressed");
    await press("Look up the ticked names");
    await shows("Matched to", "the table");
    must(!(await page.run("searched")).includes("Dentist"), "an unticked name was sent");
    if (shots) await page.shot(`${shots}/import.png`);
    return `${ticked.length} of 5 names ticked`;
  });
  await check("import: ticks only the sure ones, and has written nothing yet", async () => {
    const rows = await page.run(`[...document.querySelectorAll("tbody tr")].map((r) => [r.children[1].innerText.split("\\n")[0], r.querySelector("input").checked])`);
    must(JSON.stringify(rows) === JSON.stringify([["Movie: Purani Haveli", true], ["CHAAR DIWAARI MOVIE", true], ["Milan", false]]), JSON.stringify(rows));
    must(await page.run("JSON.stringify(events) === before"), "an event was changed before Apply");
    must((await page.run("asked")).join().endsWith("calendar.events.owned.readonly"), "it asked to write too early");
    must(!(await page.run("window.hacked")), "a title ran as code");
    return "2 sure, 1 not ticked, nothing written";
  });
  await check("import: apply changes the ticked ones only, and says so", async () => {
    await press("Apply");
    await shows("Take the wider permission back", "the result");
    const text = await page.run("document.getElementById('step').innerText");
    must(/2 events now have details, and 2 titles went into your list/.test(text) && /4 other events are exactly the same/.test(text), text);
    const changed = await page.run(`(() => { const old = JSON.parse(before); return events.filter((e, i) => JSON.stringify(e) !== JSON.stringify(old[i])).map((e) => [e.id, e.summary, e.location ?? "", !!e.description]); })()`);
    must(JSON.stringify(changed) === JSON.stringify([["a", "CHAAR DIWAARI MOVIE", "", true], ["b", "Movie: Purani Haveli", "Made Up Cinema", false]]), JSON.stringify(changed));
    const kept = await page.run("Promise.all([chrome.storage.local.get(), chrome.storage.session.get()]).then((s) => JSON.stringify(s))");
    must(!kept.includes("events.owned"), "the wide permission was stored");
    return "2 changed, 4 the same, no wide permission stored";
  });
  await check("import: undo puts the events back", async () => {
    await press("Undo that import");
    await shows("2 events put back", "the undo");
    const same = await page.run(`(() => { const old = JSON.parse(before); return events.every((e, i) => ["summary", "start", "end", "location"].every((k) => JSON.stringify(e[k]) === JSON.stringify(old[i][k])) && (e.description ?? "") === (old[i].description ?? "") && !e.extendedProperties?.private?.dibs); })()`);
    must(same, "an event is not as it was");
    must((await page.run("chrome.storage.local.get('list').then((s) => Object.keys(s.list).length)")) === 0, "titles were left in the list");
    return "all as before, list empty again";
  });
  await check("import: a refused event, a busy Google and a sign-in that ends halfway lose nothing", async () => {
    await page.run(`(() => {
      for (let i = 0; i < 40; i++) events.push({ id: "m" + i, status: "confirmed", updated: "2026-12-01T00:00:00Z", eventType: "default", summary: "Chaar Diwaari", description: "", start: { date: "2027-01-08" }, end: { date: "2027-01-09" } });
      before = JSON.stringify(events);
      trouble = { refuse: "b", busy: 3, ends: 25 };
    })()`);
    await press("Read my calendar");
    await shows("Look like films or series", "the names");
    await press("Look up the ticked names");
    await shows("Matched to", "the table");
    await press("Apply");
    await shows("Not finished:", "the stop");
    const text = await page.run("document.getElementById('step').innerText");
    must(/25 events now have details/.test(text) && /1[4-6] events left to do/.test(text) && /In your list only/.test(text), text);
    if (shots) await page.shot(`${shots}/import-stopped.png`);
    await page.run("trouble = { refuse: 'b' }; 1");
    await press("Do the rest");
    await page.until("!document.body.innerText.includes('Not finished:') && document.body.innerText.includes('exactly the same')", "the rest", 8000);
    const marked = await page.run("events.filter((e) => e.extendedProperties?.private?.dibs).length");
    must(marked === 41, `${marked} of 41 events have details`);
    must(/4 other events are exactly the same/.test(await page.run("document.getElementById('step').innerText")), "the comparison");
    await press("Undo that import");
    await shows("Nothing from an import is left", "the undo");
    const same = await page.run(`(() => { const old = JSON.parse(before); return events.every((e, i) => (e.description ?? "") === (old[i].description ?? "") && !e.extendedProperties?.private?.dibs); })()`);
    must(same, "an event is not as it was");
    return "25, then the other 16, then one undo for all 41";
  });
  await check("uninstall, reinstall, restore: the list comes back", async () => {
    const entry = { id: "movie:1", kind: "movie", title: "Chaar Diwaari", genres: ["Drama"], where: "theatre", platforms: [], dates: { theatre: { day: "2027-01-08", precision: "day", status: "confirmed", source: "tmdb-in", checkedAt: "2026-12-29T00:00:00Z" } }, state: "dated", events: {}, videos: ["made_up_vid"], origin: "click", history: [] };
    const waiting = { ...entry, id: "movie:2", title: "Raat Ki Rani", dates: {}, state: "waiting", videos: [] };
    const list = await brave.open(`chrome-extension://${id}/list.html`);
    await list.until("document.body.innerText.includes('Nothing yet')", "the list page");
    await list.run(`chrome.storage.local.set({ list: ${JSON.stringify({ "movie:1": entry, "movie:2": waiting })} }).then(() => 1)`);
    await list.until("document.querySelectorAll('#list .name').length === 1", "the list");
    // Catches the file the button would save.
    await list.run("(() => { const make = URL.createObjectURL; URL.createObjectURL = (b) => { b.text().then((t) => { window.saved = t; }); return make(b); }; HTMLAnchorElement.prototype.click = () => {}; document.getElementById('backup').click(); })()");
    const file = await list.until("window.saved", "the backup");
    must(!/tmdbKey|clientId/.test(file), "a key is in the backup");
    await brave.send("Extensions.uninstall", { id });
    const again = await brave.send("Extensions.loadUnpacked", { path: dist });
    must(again.id === expectedId, "the id changed");
    const fresh = await brave.open(`chrome-extension://${id}/list.html`);
    await fresh.until("document.body.innerText.includes('Nothing yet')", "an empty list");
    await fresh.run(`(() => { const d = new DataTransfer(); d.items.add(new File([${JSON.stringify(file)}], "b.json")); const f = document.getElementById("file"); f.files = d.files; f.dispatchEvent(new Event("change")); })()`);
    await fresh.until("document.getElementById('status').textContent.startsWith('2 titles restored')", "the restore");
    const back = await fresh.run("chrome.storage.local.get(['list', 'settings'])");
    must(Object.keys(back.list).join() === "movie:1,movie:2" && back.settings.calendarId === "made-up-calendar", JSON.stringify(back));
    return "2 titles and the calendar's id are back";
  });
  await check("new files under a running Dibs: the list says so, and one button fixes it", async () => {
    await brave.send("Extensions.uninstall", { id });
    const copy = mkdtempSync(join(tmpdir(), "dibs-update-"));
    try {
      cpSync(dist, copy, { recursive: true });
      // On for everyone who loads a folder. Without it the browser switches Dibs off instead of reloading it.
      const extensions = await brave.open("chrome://extensions");
      await extensions.until("!!chrome.developerPrivate", "the extensions page");
      await extensions.run("chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }).then(() => 1)");
      await brave.send("Extensions.loadUnpacked", { path: copy });
      const url = `chrome-extension://${id}/list.html`;
      const before = await brave.open(url);
      await before.until("document.body.innerText.includes('Nothing yet')", "the list page");
      must(!(await before.run("!!document.getElementById('old')")), "it says so with nothing changed");
      const manifest = JSON.parse(readFileSync(join(copy, "manifest.json"), "utf8"));
      writeFileSync(join(copy, "manifest.json"), JSON.stringify({ ...manifest, version: "0.0.2", version_name: "0.0.2" }));
      const stale = await brave.open(url);
      await stale.until("document.getElementById('old')?.innerText.includes('older Dibs')", "the notice");
      if (shots) await stale.shot(`${shots}/old.png`);
      // The tab closes with the press, so there is no answer to wait for.
      stale.click("#old button").catch(() => {});
      for (let i = 0; ; i++) {
        await new Promise((r) => setTimeout(r, 300));
        const next = await brave.open(url);
        const version = await next.until("chrome.runtime.getManifest().version", "the new version", 1500).catch(() => "");
        if (version === "0.0.2") { must(!(await next.run("!!document.getElementById('old')")), "the notice stayed"); return `0.0.1 to 0.0.2 after ${i + 1} looks`; }
        must(i < 12, `still running ${version || "nothing"}`);
      }
    } finally { rmSync(copy, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
  });
} finally {
  await brave.stop();
}
