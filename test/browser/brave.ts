// Starts a real Brave with a throwaway profile and talks to it over a pipe.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";

const PLACES = [
  process.env.BRAVE_PATH,
  "C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/usr/bin/brave-browser",
];

export async function startBrave(headless: boolean) {
  const exe = PLACES.find((p) => p && existsSync(p));
  if (!exe) throw new Error("Brave not found. Set BRAVE_PATH.");
  const profile = mkdtempSync(join(tmpdir(), "dibs-brave-"));
  const child = spawn(exe, [
    `--user-data-dir=${profile}`,
    "--remote-debugging-pipe",
    "--enable-unsafe-extension-debugging",
    "--no-first-run",
    "--no-default-browser-check",
    "--mute-audio",
    "--window-size=1280,900",
    ...(headless ? ["--headless=new"] : []),
    "about:blank",
  ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  const input = child.stdio[3] as Writable;
  const output = child.stdio[4] as Readable;

  let next = 1;
  const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  let rest = "";
  output.setEncoding("utf8");
  output.on("data", (chunk: string) => {
    const parts = (rest + chunk).split("\0");
    rest = parts.pop()!;
    for (const part of parts) {
      const m = JSON.parse(part);
      const w = m.id && waiting.get(m.id);
      if (!w) continue;
      waiting.delete(m.id);
      if (m.error) w.reject(new Error(m.error.message));
      else w.resolve(m.result);
    }
  });

  const send = (method: string, params: object = {}, sessionId?: string, ms = 30_000): Promise<any> =>
    new Promise((resolve, reject) => {
      const id = next++;
      const timer = setTimeout(() => { waiting.delete(id); reject(new Error(`${method} took over ${ms} ms`)); }, ms);
      waiting.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      input.write(JSON.stringify({ id, method, params, sessionId }) + "\0");
    });

  const open = async (url: string) => attach((await send("Target.createTarget", { url })).targetId);

  async function attach(targetId: string) {
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const run = async (expression: string) => {
      const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    const until = async (expression: string, what: string, ms = 20_000) => {
      const end = Date.now() + ms;
      for (;;) {
        // The page may be loading, so errors are waited out. A mistake in the test itself is not.
        const v = await run(expression).catch((e) => { if (/SyntaxError/.test(e.message)) throw e; });
        if (v) return v;
        if (Date.now() > end) throw new Error(`gave up waiting for: ${what}`);
        await new Promise((r) => setTimeout(r, 150));
      }
    };
    // The middle of an element. Like a person, wait until it is drawn and has stopped moving.
    const still = async (selector: string): Promise<{ x: number; y: number }> => {
      const spot = `(() => { const b = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return b?.width ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : null; })()`;
      let at = await until(spot, `${selector} to be drawn`);
      for (let same = 0; same < 3; ) {
        await new Promise((r) => setTimeout(r, 60));
        const now = await until(spot, `${selector} to be drawn`);
        same = now.x === at.x && now.y === at.y ? same + 1 : 0;
        at = now;
      }
      return at;
    };
    // A real mouse click, not a scripted one.
    // "during" runs between the button going down and coming up, "before" just before it goes down.
    const click = async (selector: string, during?: string, before?: string) => {
      const at = await still(selector);
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at }, sessionId);
      if (before) await run(before);
      for (const type of ["mousePressed", "mouseReleased"]) {
        await send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 }, sessionId);
        if (during && type === "mousePressed") await run(during);
      }
    };
    const front = () => send("Page.bringToFront", {}, sessionId);
    // A tab behind another one may never be drawn, so it comes to the front first.
    const shot = async (file: string) => (await front(), writeFileSync(file, Buffer.from((await send("Page.captureScreenshot", { format: "png" }, sessionId)).data, "base64")));
    return { targetId, sessionId, run, until, still, click, front, shot };
  }

  // The extension's background script. Staying attached also keeps it awake.
  async function background(id: string) {
    for (let i = 0; i < 50; i++) {
      const { targetInfos } = await send("Target.getTargets", { filter: [{ type: "service_worker" }] });
      const found = targetInfos.find((t: any) => t.url.startsWith(`chrome-extension://${id}/`));
      if (found) return attach(found.targetId);
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("the background script never started");
  }

  async function stop() {
    const gone = new Promise((r) => child.once("exit", r));
    await send("Browser.close", {}, undefined, 5000).catch(() => child.kill());
    await Promise.race([gone, new Promise((r) => setTimeout(r, 5000))]);
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }

  return { send, open, background, stop, version: (await send("Browser.getVersion")).product as string };
}
