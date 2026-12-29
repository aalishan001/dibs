// One click, from video to calendar. Everything it needs is passed in, so it can be tested without a browser.
import { decide } from "../core/decide.ts";
import { indianDay } from "../core/dates.ts";
import type { Entry, Video } from "../core/entry.ts";
import { findWork, type Lookup } from "../core/match.ts";
import { applyDecision, findSame } from "../core/merge.ts";
import { Plain } from "../core/plain.ts";
import { NOT_TRAILER, sayAdded, sayAlready, sayLook, sayOttOnly, sayOut, sayWaiting } from "../core/say.ts";
import { parseTitle } from "../core/titles.ts";
import type { Cal } from "../google/calendar.ts";
import type { Store } from "../store/store.ts";
import { type Change, writeEvents } from "./write.ts";

export type Deps = { now(): number; lookup: Lookup; cal: Cal; store: Store };
export type Undo = { id: string; before: Entry[]; changes: Change[] };
export type Outcome = { text: string; tone: "good" | "info" | "bad"; undo?: Undo; act?: "connect" | "settings" };

export async function claim(video: Video, deps: Deps): Promise<Outcome> {
  const at = new Date(deps.now()).toISOString();
  const parsed = parseTitle(video.title, video.channel, video.description);
  if (parsed.not === "song" || parsed.not === "collection") return { text: NOT_TRAILER, tone: "info" };

  // Saved before anything can fail, so a click is never lost.
  const { pending } = await deps.store.load();
  const others = pending.filter((p) => p.video.id !== video.id);
  await deps.store.save({ pending: [...others, { video, at, why: "not finished" }].slice(-200) });
  try {
    const outcome = await work();
    await deps.store.save({ pending: others });
    return outcome;
  } catch (e) {
    const why = e instanceof Error && e.message ? e.message : "Something went wrong.";
    await deps.store.save({ pending: [...others, { video, at, why }].slice(-200) });
    return { text: `${why} Your click is saved.`, tone: "bad", ...(e instanceof Plain && e.act ? { act: e.act } : {}) };
  }

  async function work(): Promise<Outcome> {
    const match = await findWork(video.id, indianDay(video.published), parsed, deps.lookup);
    const decision = decide(video, parsed, match, deps.now());
    if (decision.result === "not a trailer") return { text: NOT_TRAILER, tone: "info" };

    const { list, settings } = await deps.store.load();
    const old = findSame(list, decision, video.id);
    const before = old ? [structuredClone(old)] : [];
    const entry = applyDecision(old && structuredClone(old), decision, video.id, at);
    const changes: Change[] = [];
    await writeEvents(entry, settings, deps.cal, { today: indianDay(deps.now()), revive: true, changes, saveSettings: (s) => deps.store.save({ settings: s }) });
    if (old && old.id !== entry.id) delete list[old.id];
    list[entry.id] = entry;
    await deps.store.save({ list });

    const undo: Undo = { id: entry.id, before, changes };
    const main = (e: Entry) => e.dates.theatre ?? e.dates.premiere ?? e.dates.ott;
    if (entry.state === "look") return { text: sayLook(), tone: "info", undo };
    if (old && old.state !== "dropped" && old.state !== "look") {
      const [was, is] = [main(old), main(entry)];
      if (is && (!was || (was.day === is.day && !changes.length) || entry.asks)) return was ? { text: entry.asks ?? sayAlready(entry), tone: "info" } : { text: sayAdded(entry, decision.dateInVideo), tone: "good", undo };
      if (is && was && was.day !== is.day) return { text: sayAlready(entry, was.day), tone: "good", undo };
      if (!is) return { text: sayAlready(entry), tone: "info" };
      return { text: sayAlready(entry), tone: "info", undo };
    }
    if (entry.state === "waiting") return { text: sayWaiting(entry), tone: "info", undo };
    if (entry.state === "out") return { text: sayOut(entry), tone: "info", undo };
    const first = main(entry);
    if (first && first.day < indianDay(deps.now()) && entry.dates.ott) return { text: sayOttOnly(entry), tone: "good", undo };
    return { text: sayAdded(entry, decision.dateInVideo), tone: "good", undo };
  }
}

// Puts the list and the calendar back as they were before the click.
export async function undoClaim(undo: Undo, deps: Deps): Promise<Outcome> {
  for (const c of undo.changes) {
    if (c.before === null) await deps.cal.remove(c.calendarId, c.eventId);
    else {
      const now = await deps.cal.get(c.calendarId, c.eventId);
      if (now) await deps.cal.patch(c.calendarId, c.eventId, c.before);
    }
  }
  const { list } = await deps.store.load();
  delete list[undo.id];
  for (const e of undo.before) list[e.id] = e;
  await deps.store.save({ list });
  return { text: "Undone.", tone: "info" };
}

export async function retryPending(deps: Deps): Promise<{ done: Outcome[]; left: number }> {
  const { pending } = await deps.store.load();
  const done: Outcome[] = [];
  for (const p of pending) {
    const outcome = await claim(p.video, deps);
    if (outcome.tone === "bad") break; // still broken: keep the rest for later
    done.push(outcome);
  }
  return { done, left: (await deps.store.load()).pending.length };
}
