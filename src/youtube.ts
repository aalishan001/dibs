// Runs on YouTube. Places one button, and shows one message after a click.
// Everything else happens in the background script.
type Answer = { text: string; tone?: string; undo?: boolean; act?: "connect" | "settings" };

// Left over from before an update.
for (const id of ["dibs-button", "dibs-message"]) document.getElementById(id)?.remove();

// A click is lost if the button moves, shrinks or is swapped while the mouse
// is down. So it has a fixed size and keeps one text node for good.
const button = document.createElement("button");
const label = document.createTextNode("Dibs");
button.id = "dibs-button";
button.title = "Put the release date in my calendar";
button.append(label);
button.style.cssText = "flex:none;width:84px;height:36px;margin-left:8px;border:0;border-radius:18px;font:500 14px Roboto,Arial,sans-serif;cursor:pointer;background:#ffb300;color:#1b1b2f";

const box = document.createElement("div");
box.id = "dibs-message";
box.setAttribute("role", "status");
box.style.cssText = "position:fixed;left:24px;bottom:24px;z-index:9999;max-width:420px;display:flex;gap:16px;align-items:center;padding:14px 18px;border-radius:12px;background:#1b1b2f;color:#fff;font:14px/1.45 Roboto,Arial,sans-serif;box-shadow:0 4px 20px #0006";

// Only real clicks count, so a script on the page can't press anything here.
// The browser can name the wrong target for a real one: YouTube's animation
// between views hides our buttons from it, and a title that loads late moves
// them while the mouse is down. So a press that began on a button counts
// wherever it ends, unless the mouse was dragged away.
const buttons = new Map<HTMLButtonElement, (at: number) => void>();
const near = (e: MouseEvent, p: { x: number; y: number }) => Math.hypot(e.clientX - p.x, e.clientY - p.y) < 10;
const hits = (e: MouseEvent) =>
  [...buttons.keys()].reverse().find((b) => {
    if (e.target === b) return true;
    if (e.target !== document.documentElement || !b.isConnected) return false;
    const r = b.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  });
// Where the mouse last came to a button. If the button moves away during the
// animation, the picture on the screen still shows it there.
let rested: { on: HTMLButtonElement; x: number; y: number } | null = null;
window.addEventListener("pointermove", (e) => {
  if (!e.isTrusted) return;
  const on = hits(e);
  if (on) rested = { on, x: e.clientX, y: e.clientY };
  if (on === button) soon();
  else if (e.target !== document.documentElement) rested = null;
}, { capture: true, passive: true });
const under = (e: MouseEvent) => hits(e) ?? (e.target === document.documentElement && rested && near(e, rested) ? rested.on : undefined);
let from: { on: HTMLButtonElement; x: number; y: number } | null = null;
window.addEventListener("pointerdown", (e) => {
  const on = e.isTrusted && under(e);
  from = on ? { on, x: e.clientX, y: e.clientY } : null;
  if (on === button && !busy) look();
}, true);
window.addEventListener("click", (e) => {
  if (!e.isTrusted) return;
  const on = from && near(e, from) ? from.on : under(e);
  from = null;
  if (on?.isConnected && !on.disabled) buttons.get(on)?.(e.timeStamp);
}, true);

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const address = () => new URL(location.href).searchParams.get("v") ?? "";

// Asks reader.ts, which answers before dispatchEvent returns.
function askPlayer(): any {
  let answer: unknown = null;
  const hear = (e: Event) => { answer = (e as CustomEvent).detail; };
  document.addEventListener("dibs-answer", hear, { once: true });
  document.dispatchEvent(new CustomEvent("dibs-ask"));
  document.removeEventListener("dibs-answer", hear);
  try {
    return typeof answer === "string" ? JSON.parse(answer) : null;
  } catch {
    return null;
  }
}

// The player can be a moment behind the address bar. If it never catches up, read what is on the page.
async function readVideo(): Promise<unknown> {
  for (let i = 0; i < 12; i++) {
    const v = askPlayer();
    if (v?.id && v.id === address()) return v;
    await wait(100);
  }
  const text = (selector: string) => document.querySelector<HTMLElement>(selector)?.innerText ?? "";
  return { id: address(), title: text("ytd-watch-metadata h1") || document.title.replace(/ - YouTube$/, ""), channel: text("ytd-watch-metadata #channel-name a"), description: text("#description-inline-expander"), published: "", addressId: address() };
}

let hide: ReturnType<typeof setTimeout> | undefined;
function say(answer: Answer | null) {
  clearTimeout(hide);
  for (const b of box.querySelectorAll("button")) buttons.delete(b);
  box.replaceChildren();
  if (!answer) return box.remove();
  const text = document.createElement("span");
  text.textContent = answer.text;
  box.append(text);
  const add = (name: string, message: object, then: (a: Answer) => void) => {
    const b = document.createElement("button");
    b.textContent = name;
    b.style.cssText = "flex:none;border:0;background:none;color:#ffb300;font:500 14px Roboto,Arial,sans-serif;cursor:pointer;padding:6px";
    buttons.set(b, async () => {
      b.disabled = true;
      then(await send(message));
    });
    box.append(b);
  };
  if (answer.undo) add("Undo", { do: "undo" }, say);
  if (answer.act === "connect") add("Reconnect", { do: "connect" }, say);
  if (answer.act === "settings") add("Settings", { do: "settings" }, () => say(null));
  document.body.append(box);
  hide = setTimeout(() => say(null), 8000);
}

async function send(message: object): Promise<Answer> {
  try {
    return await chrome.runtime.sendMessage(message);
  } catch {
    return { text: "Dibs was updated. Reload this page and try again." };
  }
}

// The mouse is on the button, so a click is likely. The background script can get its connections ready.
let told = -Infinity;
function soon() {
  if (busy || performance.now() - told < 60_000) return;
  told = performance.now();
  void send({ do: "soon" });
}

// The mouse is down on the button. Looking the film up now saves the time until it comes up again.
function look() {
  const video = askPlayer();
  if (video?.id && video.id === address()) void send({ do: "look", video });
}

let busy = false;
async function press(at: number) {
  if (busy || location.pathname !== "/watch") return;
  busy = true;
  label.data = "working";
  say(null);
  // Timed from the click to the moment it can be seen: the next frame has been drawn by then.
  const drawn = new Promise<number>((done) => requestAnimationFrame(() => setTimeout(() => done(performance.now() - at))));
  const answer = await send({ do: "claim", video: await readVideo() });
  label.data = "Dibs";
  busy = false;
  say(answer);
  const total = performance.now() - at;
  if (answer.tone === "good") void drawn.then((working) => send({ do: "took", working, total }));
}

buttons.set(button, press);

// The toolbar icon and the shortcut do exactly the same.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || message !== "press") return;
  reply(true);
  void press(performance.now());
});

async function place() {
  // YouTube fills the page in after it says it has finished, so look a few times.
  for (const ms of [0, 300, 700, 1500, 3000, 5000]) {
    await wait(ms);
    if (location.pathname !== "/watch") return;
    const owner = document.querySelector("ytd-watch-metadata #owner");
    if (owner && button.parentElement === owner) return;
    if (owner) return owner.append(button);
  }
}
document.addEventListener("yt-navigate-finish", () => void place());
void place();
