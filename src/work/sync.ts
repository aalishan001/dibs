// "Sync now": looks up every title that could have news, and fixes the calendar.
import { addDays, daysBetween, indianDay } from "../core/dates.ts";
import { decide } from "../core/decide.ts";
import type { Entry, Work } from "../core/entry.ts";
import { nameOf, sayDay } from "../core/events.ts";
import { findWork, type Match } from "../core/match.ts";
import { applyDecision, type List } from "../core/merge.ts";
import { type Deps, retryPending } from "./click.ts";
import { writeEvents } from "./write.ts";

export type Summary = { text: string; set: string[]; moved: string[]; asks: string[]; failed: string[]; waiting: number };

const firstOf = (e: Entry) => e.dates.theatre ?? e.dates.premiere ?? e.dates.ott;
const KEEP = 170; // TMDB lets its details be kept for 6 months; refresh them a little earlier

export function worthChecking(e: Entry, today: string): boolean {
  if (e.state === "dropped") return false;
  const old = !!e.tmdbAt && daysBetween(e.tmdbAt.slice(0, 10), today) >= KEEP;
  if (e.state === "watched") return old;
  // Out, but not on a platform yet: the streaming date may still come.
  const since = firstOf(e)?.day ?? indianDay(e.history[0]?.at ?? "");
  if (e.state === "out") return old || (!e.platforms.length && !!since && daysBetween(since, today) < 180);
  return true;
}

// The details TMDB gave us, dropped when they can't be refreshed in time.
export function forgetOld(list: List, today: string): boolean {
  let changed = false;
  for (const e of Object.values(list)) {
    if (!e.tmdbAt || daysBetween(e.tmdbAt.slice(0, 10), today) < 180) continue;
    e.genres = [];
    e.platforms = [];
    delete e.minutes;
    delete e.tmdbAt;
    changed = true;
  }
  return changed;
}

async function lookAgain(e: Entry, deps: Deps, today: string): Promise<Match> {
  const id = /^(movie|tv):(\d+)/.exec(e.id);
  if (id) {
    const kind: Work["kind"] = id[1] === "movie" ? "movie" : "series";
    return { how: "certain", work: await deps.lookup.details({ kind, tmdbId: Number(id[2]), title: e.title, original: e.title, language: e.language ?? "" }) };
  }
  // Never matched: maybe the film is listed by now.
  const added = firstOf(e)?.said ?? indianDay(e.history[0]?.at ?? "") ?? today;
  return findWork(e.videos.at(-1) ?? "", added || today, { names: [e.title], indian: true, ...(e.season ? { season: e.season } : {}) }, deps.lookup, firstOf(e) ? { said: firstOf(e)!.day } : {});
}

export async function sync(deps: Deps, progress: (done: number, all: number) => void = () => {}): Promise<Summary> {
  const out: Summary = { text: "", set: [], moved: [], asks: [], failed: [], waiting: 0 };
  await retryPending(deps);
  const today = indianDay(deps.now());
  const at = new Date(deps.now()).toISOString();
  const { list, settings } = await deps.store.load();
  const saveSettings = (s: typeof settings) => deps.store.save({ settings: s });
  const todo = Object.values(list).filter((e) => worthChecking(e, today));

  // The Dibs calendar was deleted: its events are written again, into a new one.
  if (settings.calendarId && todo.some((e) => Object.keys(e.events).length) && !(await deps.cal.hasCalendar(settings.calendarId))) {
    for (const e of Object.values(list)) for (const [slot, r] of Object.entries(e.events)) if (r.calendarId === settings.calendarId) delete e.events[slot as keyof Entry["events"]];
    delete settings.calendarId;
    out.asks.push("Your Dibs calendar was gone, so Dibs made a new one.");
  }

  let done = 0;
  let stop: unknown;
  const queue = [...todo];
  const worker = async () => {
    for (let e; !stop && (e = queue.shift()); ) {
      try {
        const match = await lookAgain(e, deps, today);
        const was = firstOf(e);
        let next = structuredClone(e);
        if (match.work) {
          const video = { id: e.videos.at(-1) ?? "", title: e.title, channel: "", description: "", published: was?.said ?? at };
          const d = decide(video, { names: [e.title], indian: match.work.indian, ...(e.season ? { season: e.season } : {}), ...(e.platforms[0] ? { platform: e.platforms[0] } : {}) }, match, deps.now(), {});
          next = applyDecision(structuredClone(e), d, undefined, at);
        }
        refreshState(next, today);
        const now = firstOf(next);
        // Films that turn out to be the same one become one entry.
        const twin = next.id !== e.id ? list[next.id] : undefined;
        if (twin) {
          next.videos = [...new Set([...twin.videos, ...next.videos])];
          for (const [slot, r] of Object.entries(e.events)) if (r.calendarId === settings.calendarId) await deps.cal.remove(r.calendarId, r.eventId), delete next.events[slot as keyof Entry["events"]];
          Object.assign(next.events, twin.events);
        }
        await writeEvents(next, settings, deps.cal, { today, revive: false, saveSettings });
        delete list[e.id];
        list[next.id] = next;
        if (next.asks) out.asks.push(`${nameOf(next)}: ${next.asks}`);
        if (now && !was) out.set.push(`${nameOf(next)}: ${sayDay(now.day)}`);
        else if (now && was && now.day !== was.day) out.moved.push(`${nameOf(next)}: ${sayDay(was.day, "short")} to ${sayDay(now.day)}`);
        else if (next.dates.ott && e.dates.ott && next.dates.ott.day !== e.dates.ott.day) out.moved.push(`${nameOf(next)} on OTT: ${sayDay(e.dates.ott.day, "short")} to ${sayDay(next.dates.ott.day)}`);
      } catch (error) {
        const why = error instanceof Error ? error.message : "Something went wrong.";
        if ((error as { status?: number }).status === 404) out.failed.push(`${nameOf(e)}: no longer on TMDB`);
        else stop = why; // the network or a sign-in: every other title would fail the same way
      }
      progress(++done, todo.length);
    }
  };
  await calendarFirst();
  await Promise.all([worker(), worker(), worker(), worker()]);
  forgetOld(list, today);
  await deps.store.save({ list, settings });
  out.waiting = Object.values(list).filter((e) => e.state === "waiting").length;
  if (stop) out.failed.push(`${stop} Some titles were not checked.`);
  const n = (k: number, one: string, many = one) => `${k} ${k === 1 ? one : many}`;
  out.text = [n(out.set.length, "date set", "dates set"), n(out.moved.length, "moved"), `${out.waiting} still waiting`, ...(out.asks.length ? [n(out.asks.length, "needs you", "need you")] : []), ...(out.failed.length ? [n(out.failed.length, "problem", "problems")] : [])].join(", ") + ".";
  return out;

  // Made before four workers might each want one.
  async function calendarFirst() {
    if (!settings.calendarId && todo.some((e) => e.state === "dated")) {
      settings.calendarId = await deps.cal.makeCalendar();
      await saveSettings(settings);
    }
  }
}

// Time passes: a dated film becomes one that is out.
export function refreshState(e: Entry, today: string): void {
  const last = [e.dates.theatre, e.dates.premiere, e.dates.ott].filter((d) => !!d).map((d) => d!.day).sort().at(-1);
  if (e.state === "dated" && last && last < today) e.state = "out";
  else if (e.state === "out" && last && last >= today && (!e.platforms.length || e.dates.ott?.status === "confirmed")) e.state = "dated";
  // A month-only date that reaches its 1st waits on the last day of the month instead.
  for (const d of Object.values(e.dates)) {
    if (d.precision === "month" && d.day < today && d.day.slice(0, 7) === today.slice(0, 7)) {
      d.day = addDays(`${addDays(`${d.day.slice(0, 7)}-28`, 4).slice(0, 7)}-01`, -1);
      if (e.state === "out") e.state = "dated";
    }
  }
}
