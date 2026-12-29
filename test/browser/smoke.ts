// Checks in a real Brave what can be checked without anyone's account.
// Run with: npm run test:brave   (add HEADED=1 to watch it)
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { startBrave } from "./brave.ts";

const results: { ok: boolean; name: string; detail: string }[] = [];
async function check(name: string, work: () => Promise<string>) {
  const start = Date.now();
  let ok = true;
  let detail: string;
  try { detail = await work(); } catch (e) { ok = false; detail = String(e instanceof Error ? e.message : e); }
  results.push({ ok, name, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name} (${Date.now() - start} ms): ${detail}`);
}
const must = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };

const key = JSON.parse(readFileSync("dist/manifest.json", "utf8")).key as string;
const expectedId = [...createHash("sha256").update(Buffer.from(key, "base64")).digest("hex").slice(0, 32)]
  .map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");

// Stands in for Google: one address answers at once, the other shows a page and waits.
const server = createServer((req, res) => {
  if (req.url?.startsWith("/answers")) res.writeHead(302, { Location: `https://${expectedId}.chromiumapp.org/#access_token=made-up` }).end();
  else res.writeHead(200, { "Content-Type": "text/html" }).end("<h1>Please sign in</h1>");
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const brave = await startBrave(!process.env.HEADED);
console.log(brave.version);
try {
  const { id } = await brave.send("Extensions.loadUnpacked", { path: resolve("dist") });
  await check("the extension id is fixed", async () => { must(id === expectedId, `${id} is not ${expectedId}`); return id; });
  const page = await brave.open(`chrome-extension://${id}/proof.html`);
  await page.until("document.getElementById('redirect')?.textContent", "the proof page");

  const signIn = async () => {
    await check("redirect address", async () => {
      const url = await page.run("document.getElementById('redirect').textContent");
      must(url === `https://${id}.chromiumapp.org/`, url);
      return url;
    });
    // Counts new windows while a sign-in runs, the same way the proof page does.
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

  const apis = () => check("TMDB and Google Calendar answer with no host permission", async () => {
    const codes = await page.run(`Promise.all([
      fetch("https://api.themoviedb.org/3/movie/11", { headers: { Authorization: "Bearer made-up" } }),
      fetch("https://www.googleapis.com/calendar/v3/calendars", { method: "POST", headers: { Authorization: "Bearer made-up", "Content-Type": "application/json" }, body: "{}" }),
    ]).then((all) => all.map((r) => r.status))`);
    must(codes.join() === "401,401", `expected 401,401 for a made-up token, got ${codes}`);
    return "both refused a made-up token with a readable 401";
  });

  const youtube = async () => {
    const tab = await brave.open("https://www.youtube.com/results?search_query=official+trailer+2027");
    await tab.front(); // YouTube draws nothing in a tab that was never visible
    const watchId = `new URL(location.href).pathname === "/watch" && new URL(location.href).searchParams.get("v")`;
    const pressed = async (previous: string) => {
      const now = await tab.until(`(() => { const v = ${watchId}; return v && v !== "${previous}" && document.getElementById("dibs-button") && document.getElementById("movie_player")?.getPlayerResponse?.()?.videoDetails?.videoId === v && v; })()`, "a new video with the button on it");
      const before = await page.run("chrome.storage.session.get('reads').then((s) => s.reads?.length ?? 0)");
      await tab.run("document.getElementById('dibs-button').click()"); // scripted, so it must be ignored
      await tab.click("#dibs-button");
      const read = await page.until(`chrome.storage.session.get('reads').then((s) => (s.reads?.length ?? 0) > ${before} && s.reads.at(-1))`, "the read to arrive", 5000);
      must(await page.run("chrome.storage.session.get('reads').then((s) => s.reads.length)") === before + 1, "a scripted click was counted");
      must(read.video, `the button could not read the video: ${read.error}`);
      must(read.video.id === now, `read ${read.video.id}, the address says ${now}`);
      must(read.video.title && read.video.channel && read.video.published, "a field is empty");
      const stale = await tab.run("window.ytInitialPlayerResponse?.videoDetails?.videoId ?? 'missing'");
      return { id: now as string, detail: `id matches, description ${read.video.description.length} characters, published ${read.video.published}, ${read.ms} ms, the page's global says ${stale === now ? "the same" : stale === "missing" ? "nothing" : "an older video"}` };
    };
    let first = "";
    await check("reads the video after clicking from search", async () => {
      await tab.until("!!document.querySelector('ytd-video-renderer a#video-title')", "search results");
      await tab.run("document.querySelector('ytd-video-renderer a#video-title').click()");
      const r = await pressed("");
      first = r.id;
      return r.detail;
    });
    await check("reads the right video after moving to another", async () => {
      must(first, "the first video never opened");
      const link = `[...document.querySelectorAll('#secondary a[href^="/watch?v="]')].find((a) => !a.href.includes("${first}") && !a.href.includes("list="))`;
      await tab.until(`!!${link}`, "suggested videos");
      await tab.run(`${link}.click()`);
      return (await pressed(first)).detail;
    });
    await check("a click isn't lost when YouTube finishes loading in the middle of it", async () => {
      const times = 20;
      // Counts the moment of each read, because the list itself keeps only the last ten.
      const last = "chrome.storage.session.get('reads').then((s) => s.reads?.at(-1)?.at ?? 'none')";
      for (let i = 1; i <= times; i++) {
        const before = await page.run(last);
        await tab.click("#dibs-button", "document.dispatchEvent(new CustomEvent('yt-navigate-finish')), 1");
        await page.until(`${last}.then((at) => at !== "${before}")`, `read ${i} of ${times} to arrive`, 3000);
      }
      return `${times} of ${times} arrived`;
    });
    await check("reads the video from the toolbar icon", async () => {
      const before = await page.run("chrome.storage.session.get('reads').then((s) => s.reads?.at(-1)?.at ?? 'none')");
      const address = await tab.run("location.href");
      const { targetInfos } = await brave.send("Target.getTargets", { filter: [{ type: "tab" }] });
      const target = targetInfos.find((t: any) => t.url === address);
      must(target, "the video's tab was not found");
      await brave.send("Extensions.triggerAction", { id, targetId: target.targetId });
      const read = await page.until(`chrome.storage.session.get('reads').then((s) => s.reads?.at(-1)?.at !== "${before}" && s.reads.at(-1))`, "the read to arrive", 5000);
      must(read.from === "icon" && read.video && read.video.id === read.video.addressId, JSON.stringify(read).slice(0, 300));
      return `id matches, ${read.ms} ms`;
    });
    await check("the icon's ok goes away, so it can't seem to belong to the next video", async () => {
      const badges = "chrome.tabs.query({}).then((all) => Promise.all(all.map((t) => chrome.action.getBadgeText({ tabId: t.id })))).then((b) => b.join(''))";
      await page.until(`${badges}.then((b) => b === "ok")`, "the ok to show", 2000);
      const start = Date.now();
      await page.until(`${badges}.then((b) => b === "")`, "the ok to go away", 6000);
      return `gone after about ${((Date.now() - start) / 1000).toFixed(1)} s`;
    });
  };

  await Promise.all([signIn(), apis(), youtube()]);
} finally {
  await brave.stop();
  server.close();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed} of ${results.length} passed`);
process.exit(failed ? 1 : 0);
