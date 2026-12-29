// A page for measuring how often Dibs is right on real trailers. It is only
// built when a list of trailers is on this computer, and is never released.
// It uses the TMDB key in Settings, writes nothing and touches no calendar.
import { decide } from "../../src/core/decide.ts";
import { indianDay, readDates } from "../../src/core/dates.ts";
import type { Video, Work } from "../../src/core/entry.ts";
import { findWork, type Lookup } from "../../src/core/match.ts";
import { parseTitle } from "../../src/core/titles.ts";
import { browserStore } from "../../src/store/store.ts";
import { tmdb } from "../../src/tmdb/client.ts";

const at = (id: string) => document.getElementById(id)!;
const { tmdbKey } = (await browserStore.load()).settings;
const videos = (await (await fetch("check.json")).json()) as Video[];
const lines: string[] = [];
const matched: Work[] = [];

async function one(v: Video, i: number) {
  let calls = 0;
  const api = tmdb(tmdbKey!);
  const counted: Lookup = { search: (...a) => (calls++, api.search(...a)), details: (c) => (calls++, api.details(c)) };
  const parsed = parseTitle(v.title, v.channel, v.description);
  const start = performance.now();
  try {
    const match = parsed.not === "song" || parsed.not === "collection" ? { how: "none" as const } : await findWork(v.id, indianDay(v.published), parsed, counted);
    if (match.work) matched.push(match.work);
    const d = decide(v, parsed, match, Date.now());
    const text = readDates(v.title, v.description, indianDay(v.published));
    const said = text.theatre ?? text.stream ?? text.plain;
    lines[i] = [i + 1, v.id, v.title.slice(0, 90), `=> ${d.result}`, `${d.id} ${d.title}${d.season ? ` S${d.season}` : ""}`, `match ${match.how}`, ...Object.entries(d.dates).map(([slot, x]) => `${slot} ${x.day}${x.precision === "month" ? " (month)" : ""} ${x.status} ${x.source}`), d.platforms.join("/"), said ? `text "${said.words}" ${said.day}` : "no date in text", ...d.notes, `${calls} calls ${Math.round(performance.now() - start)} ms`].filter(Boolean).join(" | ");
  } catch (e) {
    lines[i] = `${i + 1} | ${v.id} | ${v.title.slice(0, 90)} | ERROR ${e instanceof Error ? e.message : e}`;
  }
  at("status").textContent = `${lines.filter(Boolean).length} of ${videos.length} done...`;
}

if (!tmdbKey) at("status").textContent = "Add your TMDB key in Settings first, then reload this page.";
else {
  const queue = videos.map((v, i) => [v, i] as const);
  await Promise.all([0, 1, 2, 3].map(async () => { for (let q; (q = queue.shift()); ) await one(...q); }));
  // Does TMDB hand over trailers in Indian languages when asked for them?
  const indian = matched.filter((w) => w.indian && w.kind === "movie").slice(0, 6);
  for (const w of indian) lines.push(`trailers listed for ${w.title} (${w.language}): ${w.trailers.length}`);
  at("status").textContent = `Done. ${videos.length} trailers, ${new Date().toISOString().slice(0, 10)}.`;
  at("out").textContent = lines.join("\n");
  const copy = at("copy") as HTMLButtonElement;
  copy.disabled = false;
  copy.onclick = async () => { await navigator.clipboard.writeText(lines.join("\n")); copy.textContent = "Copied"; };
}
