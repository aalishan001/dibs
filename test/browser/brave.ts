// Starts a real Brave with a throwaway profile and talks to it over a pipe.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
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

  async function open(url: string) {
    const { targetId } = await send("Target.createTarget", { url });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const run = async (expression: string) => {
      const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    const until = async (expression: string, what: string, ms = 20_000) => {
      const end = Date.now() + ms;
      for (;;) {
        const v = await run(expression).catch(() => undefined);
        if (v) return v;
        if (Date.now() > end) throw new Error(`gave up waiting for: ${what}`);
        await new Promise((r) => setTimeout(r, 150));
      }
    };
    // A real mouse click in the middle of an element, not a scripted one.
    // "during" runs between the button going down and coming up.
    const click = async (selector: string, during?: string) => {
      const at = await run(`(() => { const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
      for (const type of ["mousePressed", "mouseReleased"]) {
        await send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 }, sessionId);
        if (during && type === "mousePressed") await run(during);
      }
    };
    const front = () => send("Page.bringToFront", {}, sessionId);
    return { targetId, sessionId, run, until, click, front };
  }

  async function stop() {
    const gone = new Promise((r) => child.once("exit", r));
    await send("Browser.close", {}, undefined, 5000).catch(() => child.kill());
    await Promise.race([gone, new Promise((r) => setTimeout(r, 5000))]);
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }

  return { send, open, stop, version: (await send("Browser.getVersion")).product as string };
}
