// The button on YouTube. For now it only shows what was read from the video.
//
// A click is lost if the button moves, shrinks or is swapped while the mouse
// is down, and YouTube can finish loading at any moment. So the button has a
// fixed size, keeps one text node for good, and messages go in their own box.
const FIXED = "position:fixed;right:16px;z-index:9999;font:500 14px Roboto,Arial,sans-serif;border-radius:18px;";

const button = document.createElement("button");
const label = document.createTextNode("Dibs");
button.id = "dibs-button";
button.append(label);
button.style.cssText = `${FIXED}bottom:16px;width:96px;height:36px;border:0;cursor:pointer`;

const message = document.createElement("div");
message.id = "dibs-message";
message.setAttribute("role", "status");
message.style.cssText = `${FIXED}bottom:60px;max-width:360px;padding:8px 14px;background:#222;color:#fff;pointer-events:none`;

// Asks reader.ts, which answers before dispatchEvent returns.
function askPlayer(): unknown {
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

function say(text: string) {
  message.textContent = text;
  if (text) document.body.append(message);
  else message.remove();
}

async function press() {
  label.data = "working";
  try {
    const start = performance.now();
    const raw = askPlayer();
    const read = await chrome.runtime.sendMessage({ raw, ms: Math.round(performance.now() - start) });
    say(read?.video ? `Read: ${read.video.title}` : `Couldn't read this video: ${read?.error ?? "no answer"}`);
  } catch {
    say("Dibs was updated. Reload this page.");
  }
  label.data = "Dibs";
}

// Only real clicks count, so a script on the page can't press it. While YouTube
// animates between views, the browser reports clicks on the bare page instead
// of what is under the pointer. Those count too if they are on the button.
window.addEventListener("click", (click) => {
  if (!click.isTrusted || !button.isConnected) return;
  if (click.target === document.documentElement) {
    const b = button.getBoundingClientRect();
    if (click.clientX < b.left || click.clientX > b.right || click.clientY < b.top || click.clientY > b.bottom) return;
  } else if (click.target !== button) return;
  void press();
}, true);

const place = () => {
  say("");
  if (location.pathname !== "/watch") button.remove();
  else if (!button.isConnected) document.body.append(button);
};
document.addEventListener("yt-navigate-finish", place);
place();
