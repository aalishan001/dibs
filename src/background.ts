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
  await chrome.action.setBadgeText({ tabId: tab.id, text: read.video ? "ok" : "!" });
});

// A click on the button gives no such access, so the page's own reader sends the video.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !sender.tab) return;
  keep("button", message?.raw, Number(message?.ms) || 0).then(reply);
  return true; // the reply comes later
});
