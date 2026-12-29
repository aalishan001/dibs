import { alone, browserStore } from "../store/store.ts";
import { ask, byId } from "./dom.ts";
import { sayIfOld } from "./fresh.ts";

const status = byId("status");
const say = (text: string) => { status.textContent = text; status.hidden = !text; };
const load = async () => (await browserStore.load()).settings;
const FIELDS = ["clientId", "tmdbKey", "calendarId"] as const;

const save = () => alone(async () => {
  const settings = await load();
  for (const f of FIELDS) {
    const value = byId<HTMLInputElement>(f).value.trim();
    if (value) settings[f] = value;
    else delete settings[f];
  }
  await chrome.storage.local.set({ settings });
});

async function show() {
  const settings = await load();
  for (const f of FIELDS) byId<HTMLInputElement>(f).value = settings[f] ?? "";
  const { times = [] } = (await chrome.storage.local.get("times")) as { times?: number[][] };
  const sorted = (i: number) => times.map((t) => t[i] ?? 0).sort((a, b) => a - b);
  const at = (list: number[], share: number) => list[Math.min(list.length - 1, Math.floor(list.length * share))];
  byId("speed").textContent = times.length
    ? `${times.length} clicks measured. "Working" shows after ${at(sorted(0), 0.5)} ms. The event is in the calendar after ${at(sorted(1), 0.5)} ms typically, ${at(sorted(1), 0.95)} ms at the slow end.`
    : "Nothing measured yet.";
}

const run = (id: string, message: object, before = async () => {}) => {
  byId<HTMLButtonElement>(id).onclick = async (e) => {
    const b = e.currentTarget as HTMLButtonElement;
    b.disabled = true;
    say("Working...");
    try {
      await save();
      await before();
      say((await ask(message)).text);
    } catch (error) {
      say(error instanceof Error ? error.message : "Something went wrong.");
    }
    b.disabled = false;
    await show();
  };
};

void sayIfOld();
byId("redirect").textContent = chrome.identity.getRedirectURL();
await show(); // before anything can be saved, or an empty field would delete what is stored
for (const f of FIELDS) byId(f).addEventListener("change", save);
run("connect", { do: "connect" }, async () => {
  const s = await load();
  if (!s.clientId || !s.tmdbKey) throw new Error("Fill in both fields first.");
});
run("disconnect", { do: "disconnect" });
run("rebuild", { do: "rebuild" });
byId("shortcuts").onclick = () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
void ask({ do: "retry" }).catch(() => {});
