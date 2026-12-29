// A browser keeps running the old Dibs after the files in its folder are
// replaced, until someone presses reload. These pages come from the new files,
// so they can notice and say so.
import { h } from "./dom.ts";

type Manifest = { version: string; version_name?: string };
const build = (m: Manifest) => m.version_name ?? m.version;

export async function sayIfOld() {
  const running = chrome.runtime.getManifest();
  const files = await fetch("manifest.json", { cache: "no-store" }).then((r) => r.json() as Promise<Manifest>, () => running);
  if (build(files) === build(running)) return;
  document.querySelector("header")?.after(h("div", { id: "old", class: "note", role: "status" },
    "Your browser is still running an older Dibs. ",
    h("button", { click: () => chrome.runtime.reload() }, "Reload Dibs"),
    " This tab will close. Then refresh any YouTube tabs."));
}
