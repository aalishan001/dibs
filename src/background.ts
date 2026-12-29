import { cleanVideo, readPlayer, type Video } from "./video.ts";

// Keep saved settings away from the script that runs on YouTube.
chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

export type Read = { from: "icon" | "button"; at: string; ms: number; video?: Video; error?: string };

async function keep(from: Read["from"], raw: unknown, ms: number, error = "the player gave no answer"): Promise<Read> {
  const video = cleanVideo(raw);
  const read: Read = { from, at: new Date().toISOString(), ms, ...(video ? { video } : { error }) };
  const { reads = [] } = await chrome.storage.session.get("reads");
  await chrome.storage.session.set({ reads: [...(reads as Read[]), read].slice(-10) });
  return read;
}

// YouTube changes videos without reloading, so the browser never clears the
// badge by itself and it would seem to belong to the next video.
const clearing = new Map<number, ReturnType<typeof setTimeout>>();
async function badge(tabId: number, text: string) {
  clearTimeout(clearing.get(tabId));
  await chrome.action.setBadgeText({ tabId, text });
  clearing.set(tabId, setTimeout(() => {
    clearing.delete(tabId);
    chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {}); // the tab may be closed by now
  }, 3000));
}

// The toolbar icon may look into the page because of activeTab.
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id || !tab.url?.startsWith("https://www.youtube.com/watch")) return void chrome.runtime.openOptionsPage();
  const start = performance.now();
  let raw: unknown;
  let error: string | undefined;
  try {
    const [frame] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: "MAIN", func: readPlayer });
    raw = frame?.result;
  } catch (e) {
    error = String(e instanceof Error ? e.message : e).slice(0, 200);
  }
  const read = await keep("icon", raw, Math.round(performance.now() - start), error);
  await badge(tab.id, read.video ? "ok" : "!");
});

// A click on the button gives no such access, so the page's own reader sends the video.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !sender.tab) return;
  keep("button", message?.raw, Number(message?.ms) || 0).then(reply);
  return true; // the reply comes later
});
