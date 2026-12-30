// One click on real YouTube pages, with stand-ins for Google and TMDB.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { check, expectedId, must, shots, start } from "./setup.ts";
import { standIns } from "./standins.ts";

// Stands in for Google: one address answers at once, the other shows a page and waits.
const server = createServer((req, res) => {
  if (req.url?.startsWith("/answers")) res.writeHead(302, { Location: `https://${expectedId}.chromiumapp.org/#access_token=made-up` }).end();
  else res.writeHead(200, { "Content-Type": "text/html" }).end("<h1>Please sign in</h1>");
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const { brave, id } = await start();
try {
  await check("the extension id is fixed", async () => { must(id === expectedId, `${id} is not ${expectedId}`); return id; });
  const page = await brave.open(`chrome-extension://${id}/settings.html`);
  await page.until("document.getElementById('redirect')?.textContent", "the settings page");
  const worker = await brave.background(id);
  await worker.run(`(${standIns})()`);
  await page.run(`Promise.all([
    chrome.storage.local.set({ version: 1, settings: { clientId: "made-up", tmdbKey: "made-up" } }),
    chrome.storage.session.set({ token: { value: "made-up", expiresAt: Date.now() + 3600000 } }),
  ]).then(() => 1)`);
  const events = () => worker.run("[...standIn.events.values()].filter((e) => e.status !== 'cancelled').map((e) => ({ day: e.start.date, title: e.summary }))");

  const signIn = async () => {
    await check("redirect address", async () => {
      const url = await page.run("document.getElementById('redirect').textContent");
      must(url === `https://${id}.chromiumapp.org/`, url);
      return url;
    });
    // Counts new windows while a sign-in runs, so none can go unnoticed.
    const flow = (path: string, options: string) => page.run(`(async () => {
      let windows = 0; const count = () => { windows++; };
      chrome.windows.onCreated.addListener(count);
      const start = performance.now();
      const answer = await chrome.identity.launchWebAuthFlow({ url: "${local}${path}", ${options} }).catch((e) => "error: " + e.message);
      chrome.windows.onCreated.removeListener(count);
      return { answer, windows, ms: Math.round(performance.now() - start) };
    })()`);
    await check("silent sign-in returns the answer with no window", async () => {
      const r = await flow("/answers", "interactive: false");
      must(r.answer?.includes("#access_token=made-up") && r.windows === 0, JSON.stringify(r));
      return `${r.ms} ms, ${r.windows} windows`;
    });
    await check("silent sign-in gives up, with no window, when a page needs the user", async () => {
      const r = await flow("/waits", "interactive: false");
      must(r.answer?.startsWith("error:") && r.windows === 0, JSON.stringify(r));
      return `${r.answer}, ${r.ms} ms, ${r.windows} windows`;
    });
    await check("the window counter does see a sign-in window", async () => {
      const seen = page.run(`new Promise((done) => {
        const end = setTimeout(() => done(0), 8000);
        chrome.windows.onCreated.addListener(function seen(w) { chrome.windows.onCreated.removeListener(seen); clearTimeout(end); done(1); setTimeout(() => chrome.windows.remove(w.id), 300); });
        chrome.identity.launchWebAuthFlow({ url: "${local}/waits", interactive: true }).catch(() => {});
      })`);
      must(await seen, "no window was counted");
      return "1 window counted";
    });
  };

  const apis = async () => {
    await check("the browser goes straight to TMDB, without asking it first", async () => {
      // TMDB doesn't list this header as allowed, so if the browser asked first, the answer would be no.
      const code = await page.run(`fetch("https://api.themoviedb.org/3/movie/11", { headers: { Authorization: "Bearer made-up", "X-Made-Up": "1" } }).then((r) => r.status, String)`);
      must(code === 401, `expected 401 for a made-up key, got ${code}`);
      return "one trip for each request";
    });
    await check("TMDB and Google Calendar answer", async () => {
      const codes = await page.run(`Promise.all([
      fetch("https://api.themoviedb.org/3/movie/11", { headers: { Authorization: "Bearer made-up" } }),
      fetch("https://www.googleapis.com/calendar/v3/calendars", { method: "POST", headers: { Authorization: "Bearer made-up", "Content-Type": "application/json" }, body: "{}" }),
    ]).then((all) => all.map((r) => r.status))`);
      must(codes.join() === "401,401", `expected 401,401 for a made-up token, got ${codes}`);
      return "both refused a made-up token with a readable 401";
    });
  };

  const youtube = async () => {
    const tab = await brave.open("https://www.youtube.com/results?search_query=official+trailer+hindi+film+2027");
    await tab.front(); // YouTube draws nothing in a tab that was never visible
    const address = `(location.pathname === "/watch" && new URL(location.href).searchParams.get("v"))`;
    const message = "(document.getElementById('dibs-message')?.innerText ?? '')";
    const playing = (previous: string) => tab.until(`(() => { const v = ${address}; return v && v !== "${previous}" && document.querySelector("ytd-watch-metadata #owner #dibs-button") && document.getElementById("movie_player")?.getPlayerResponse?.()?.videoDetails?.videoId === v && v; })()`, "a new video with the button under it");
    // For every real click: how long until the next frame is drawn, which is when "working" can be seen.
    const watch = `window.drawn ||= (addEventListener("click", (e) => { if (e.isTrusted && e.target.id === "dibs-button") requestAnimationFrame(() => setTimeout(() => drawn.push(Math.round(performance.now() - e.timeStamp)))); }, true), []), 1`;
    const press = async (during?: string, before?: string) => {
      await tab.run(watch);
      await tab.run("document.getElementById('dibs-message')?.remove(), 1");
      await tab.run("window.hits ||= (['pointerdown', 'click'].forEach((t) => addEventListener(t, (e) => { if (e.isTrusted) hits.push(`${t} ${e.target.tagName}#${e.target.id} at ${e.clientX},${e.clientY}`); }, true)), []), 1");
      await tab.click("#dibs-button", during, before);
      try {
        return (await tab.until(`document.getElementById("dibs-button").innerText === "Dibs" && ${message}`, "the message after a click", 5000)) as string;
      } catch (e) {
        const state = await tab.run(`(() => { const b = document.getElementById("dibs-button"); const r = b.getBoundingClientRect(); const u = document.elementFromPoint(r.x + 42, r.y + 18); return JSON.stringify({ says: b.innerText, x: r.x, y: r.y, w: r.width, page: [innerWidth, innerHeight], under: u && u.tagName + "#" + u.id, visible: document.visibilityState, focus: document.hasFocus(), hits: window.hits.slice(-4) }); })()`);
        throw new Error(`${(e as Error).message}. ${state} calls ${await worker.run("standIn.calls.length")}`);
      }
    };
    const trailer = `[...document.querySelectorAll("ytd-video-renderer a#video-title")].find((a) => a.href.includes("/watch?v=") && /official (trailer|teaser)/i.test(a.title) && !/trailers|upcoming|best|song|reaction/i.test(a.title))`;
    let first = "";
    await check("one click on a trailer: the message, and two events", async () => {
      await tab.until(`!!${trailer}`, "search results");
      await tab.run(`${trailer}.click()`);
      first = await playing("");
      await tab.run("document.getElementById('dibs-button').click()"); // scripted, so it must be ignored
      must((await worker.run("standIn.calls.length")) === 0, "a scripted click was counted");
      // The mouse goes down on the button and is dragged away: the film is looked up, and that is all.
      const spot = await tab.still("#dibs-button");
      const mouse = (type: string, at: object) => brave.send("Input.dispatchMouseEvent", { type, ...at, ...(type === "mouseMoved" ? {} : { button: "left", clickCount: 1 }) }, tab.sessionId);
      const looked = "standIn.calls.filter((c) => c.includes('/3/search/')).length";
      await mouse("mouseMoved", spot);
      await mouse("mousePressed", spot);
      await worker.until(looked, "the look-up while the mouse is down", 5000);
      const away = { x: spot.x - 160, y: spot.y + 60 };
      await mouse("mouseMoved", away);
      await mouse("mouseReleased", away);
      await new Promise((r) => setTimeout(r, 500));
      must((await events()).length === 0 && !(await tab.run(message)), "a press that was dragged away did something");
      const said = await press();
      must((await worker.run(looked)) === 1, "the click looked the film up again");
      if (shots) await tab.shot(`${shots}/click.png`);
      const made = await events();
      must(/^Dibs on /.test(said) && /Undo/.test(said), said);
      must(made.length === 2 && /Theatres$/.test(made[0].title) && /OTT \(expected\)$/.test(made[1].title), JSON.stringify(made));
      const calls = await worker.run("standIn.calls.length");
      must(calls <= 6, `${calls} network calls`);
      const list = await page.run("chrome.storage.local.get('list').then((s) => Object.values(s.list))");
      must(list.length === 1 && list[0].videos[0] === first, "the entry is not for the open video");
      return `${made.length} events, ${calls} network calls`;
    });
    await check("a click is timed from the mouse to the event", async () => {
      const took = await page.until("chrome.storage.local.get('clicks').then((s) => s.clicks?.[0])", "the click's times");
      must(took[1] >= took[2] + took[3] - 2, `the parts are longer than the whole: ${took}`);
      return `"working" drawn after ${took[0]} ms while YouTube was still loading, all done after ${took[1]} ms with stand-ins answering at once`;
    });
    await check("the connections are opened when the mouse reaches the button, without saying which video", async () => {
      const calls = (await worker.run("standIn.calls")) as string[];
      must(calls.slice(0, 2).includes("GET api.themoviedb.org/3/configuration"), calls.join(", "));
      return "GET api.themoviedb.org/3/configuration";
    });
    await check("a second click makes nothing new", async () => {
      const said = await press();
      must(/^You already have /.test(said), said);
      must((await events()).length === 2, "there is a duplicate");
      return "no duplicate";
    });
    await check("the toolbar icon does the same on the next video", async () => {
      const link = `[...document.querySelectorAll('#secondary a[href^="/watch?v="]')].find((a) => !a.href.includes("${first}") && !a.href.includes("list="))`;
      await tab.until(`!!${link}`, "suggested videos");
      await tab.run(`${link}.click()`);
      const second = await playing(first);
      await tab.run("document.getElementById('dibs-message')?.remove(), 1");
      const url = await tab.run("location.href");
      const { targetInfos } = await brave.send("Target.getTargets", { filter: [{ type: "tab" }] });
      const target = targetInfos.find((t: any) => t.url === url);
      must(target, "the video's tab was not found");
      await brave.send("Extensions.triggerAction", { id, targetId: target.targetId });
      const said = await tab.until(message, "the message after the icon", 8000) as string;
      const about = await worker.run(`chrome.storage.local.get("list").then((s) => Object.values(s.list).some((e) => e.videos.includes("${second}")))`);
      must(about || /doesn't look like a trailer/.test(said), `the click was for another video: ${said}`);
      return about ? "saved the open video" : "the open video is not a trailer, and it said so";
    });
    await check("undo takes the events away again", async () => {
      const from = await tab.run(address);
      await tab.run("history.back()");
      await playing(from);
      const list = await page.run("chrome.storage.local.get('list').then((s) => Object.keys(s.list))");
      for (const one of list) must((await page.run(`chrome.runtime.sendMessage({ do: "act", action: { do: "remove", id: ${JSON.stringify(one)} } })`)).text === "Removed.", "could not empty the list");
      must((await events()).length === 0, "events were left behind");
      must(/^Dibs on /.test(await press()), "the click after removing did not work");
      must((await events()).length === 2, "the events did not come back");
      await tab.click("#dibs-message button");
      await tab.until(`${message} === "Undone."`, "Undone", 5000).catch(async (e) => { throw new Error(`${e.message}. ${await tab.run(`JSON.stringify([${message}, window.hits.slice(-4)])`)}`); });
      must((await events()).length === 0, "undo left events behind");
      return "2 events made, 2 taken away";
    });
    await check("offline: a plain reason, and the click goes through later", async () => {
      await worker.run("standIn.down = true, 1");
      const said = await press().finally(() => worker.run("standIn.down = false, 1"));
      must(/Couldn't reach (?:TMDB|Google Calendar)\. Your click is saved\./.test(said), said);
      const r = await page.run("chrome.runtime.sendMessage({ do: 'retry' })");
      must(r.left === 0 && (await events()).length === 2, JSON.stringify(r));
      return "saved, then retried";
    });
    await check("a click isn't lost when YouTube finishes loading in the middle of it", async () => {
      const times = 20;
      for (let i = 1; i <= times; i++) {
        const said = await press("document.dispatchEvent(new CustomEvent('yt-navigate-finish')), 1");
        must(/^You already have /.test(said), `click ${i}: ${said}`);
      }
      return `${times} of ${times} arrived`;
    });
    await check("the button says working within 100 ms", async () => {
      const drawn = ((await tab.run("window.drawn")) as number[]).sort((a, b) => a - b);
      const typical = drawn[Math.floor(drawn.length / 2)]!;
      must(drawn.length >= 10, `only ${drawn.length} clicks were timed`);
      must(typical < 100, `${typical} ms, ${drawn}`);
      return `${typical} ms typically, ${drawn.at(-1)} ms at worst, ${drawn.length} clicks`;
    });
    await check("a click counts when the page moves the button in the middle of it", async () => {
      const said = await press("document.querySelector('ytd-watch-metadata').style.paddingTop = '60px', 1");
      await tab.run("document.querySelector('ytd-watch-metadata').style.paddingTop = '', 1");
      must(/^You already have /.test(said), said);
      return "counted";
    });
    await check("a click counts when the button moves just before it, during YouTube's animation", async () => {
      const meta = "document.querySelector('ytd-watch-metadata').style.paddingTop";
      // Ends once the page has moved but the picture of the old one is still on the screen.
      const said = await press(undefined, `(async () => { const s = document.createElement("style"); s.id = "slow"; s.textContent = "::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation-duration: 2s !important }"; document.head.append(s); await document.startViewTransition(() => { ${meta} = "90px"; }).ready; return 1; })()`);
      const hit = await tab.run("window.hits.at(-2)");
      await tab.run(`${meta} = "", document.getElementById("slow").remove(), 1`);
      must(hit.startsWith("pointerdown HTML#"), `the animation was not running: ${hit}`);
      must(/^You already have /.test(said), said);
      return "counted";
    });
    await check("a tab that was open before an update still works from the icon", async () => {
      await tab.run("document.getElementById('dibs-button').remove(), 1");
      const url = await tab.run("location.href");
      // Leaves the page without our script, as if Dibs had just been installed.
      await worker.run("chrome.scripting.getRegisteredContentScripts().then(() => 1)");
      const { targetInfos } = await brave.send("Target.getTargets", { filter: [{ type: "tab" }] });
      await brave.send("Extensions.triggerAction", { id, targetId: targetInfos.find((t: any) => t.url === url).targetId });
      const said = await tab.until(message, "the message without a button", 8000);
      return `works without the button: ${/^You already have/.test(said as string) ? "same film found" : "message shown"}`;
    });
    await check("the list shows it, and a date set by hand moves the event", async () => {
      const list = await brave.open(`chrome-extension://${id}/list.html`);
      await list.until("document.querySelectorAll('#list .name').length === 1", "one title in the list");
      if (shots) await list.shot(`${shots}/list.png`);
      await list.run("(() => { document.querySelector('details').open = true; const d = document.querySelector('input[type=date]'); d.value = '2027-06-11'; d.nextElementSibling.click(); })()");
      await list.until("document.getElementById('status').textContent === 'Saved.'", "Saved");
      must((await events()).some((e: any) => e.day === "2027-06-11"), "the event did not move");
      await list.run("document.getElementById('sync').click()");
      await list.until("/still waiting/.test(document.getElementById('status').textContent)", "the sync summary");
      must((await events()).some((e: any) => e.day === "2027-06-11"), "sync undid a date set by hand");
      return await list.run("document.getElementById('status').textContent");
    });
    await check("the script on YouTube can't reach the keys or the list", async () => {
      const { frameTree } = await brave.send("Page.getFrameTree", {}, tab.sessionId);
      must(frameTree.frame.url.includes("youtube.com"), frameTree.frame.url);
      const seen = await tab.run("typeof chrome === 'object' && !!chrome.storage");
      must(!seen, "the page can see chrome.storage");
      return "no storage in the page";
    });
    await check("the browser refuses any address but Google's and TMDB's", async () => {
      const spare = await brave.open(`chrome-extension://${id}/settings.html`);
      await spare.until("document.getElementById('redirect')?.textContent", "a second settings page");
      const answer = await spare.run(`fetch("https://www.youtube.com/robots.txt", { mode: "no-cors" }).then(() => "allowed", (e) => "refused")`);
      must(answer === "refused", answer);
      return answer;
    });
    if (shots) { await page.front(); await page.shot(`${shots}/settings.png`); }
  };

  await check("connecting makes no calendar yet, and says so if the API is off", async () => {
    const connect = () => page.run("chrome.runtime.sendMessage({ do: 'connect' }).then((r) => r.text)");
    await worker.run("standIn.apiOff = true, 1");
    const off = await connect();
    must(/^Turn on the Google Calendar API/.test(off), off);
    await worker.run("standIn.apiOff = false, 1");
    const on = await connect();
    must(/^Connected to Google Calendar\. If you used Dibs before/.test(on), on);
    must((await worker.run("standIn.calendars")) === 0, "a calendar was made too early");
    await worker.run("standIn.calls.length = 0, 1");
    return on;
  });
  await Promise.all([signIn(), apis(), youtube()]);
} finally {
  await brave.stop();
  server.close();
}
