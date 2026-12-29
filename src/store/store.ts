import type { Entry, Video } from "../core/entry.ts";
import type { List } from "../core/merge.ts";
import type { GEvent } from "../google/calendar.ts";

export type Settings = { clientId?: string; tmdbKey?: string; calendarId?: string; hint?: string };
export type Pending = { video: Video; at: string; why: string };
export type ImportRun = { at: string; events: GEvent[]; entries: Record<string, Entry | null> }; // how things were before an import
export type Data = { settings: Settings; list: List; pending: Pending[]; imports: ImportRun[] };
export type Store = { load(): Promise<Data>; save(part: Partial<Data>): Promise<void> };

export const VERSION = 1;

// Brings whatever an older version saved up to today's shape. Never throws data away.
export function migrate(raw: Record<string, any>): Data & { version: number } {
  const settings: Settings = { ...(raw.settings ?? {}) };
  // Version 0, the test page, kept these on their own.
  for (const k of ["clientId", "tmdbKey", "calendarId", "hint"] as const) if (!raw.version && typeof raw[k] === "string" && !settings[k]) settings[k] = raw[k];
  return { version: VERSION, settings, list: (raw.list ?? {}) as Record<string, Entry>, pending: Array.isArray(raw.pending) ? raw.pending : [], imports: Array.isArray(raw.imports) ? raw.imports : [] };
}

export const browserStore: Store = {
  async load() {
    const read = async () => {
      const raw = await chrome.storage.local.get(["version", "settings", "list", "pending", "imports", "clientId", "tmdbKey", "calendarId", "hint"]);
      return { raw, now: raw.version === VERSION ? ({ settings: raw.settings ?? {}, list: raw.list ?? {}, pending: raw.pending ?? [], imports: raw.imports ?? [] } as Data) : undefined };
    };
    const { now } = await read();
    if (now) return now;
    // One at a time, looking again inside. Otherwise a page that had read the
    // old shape could write over what another one has saved since.
    return navigator.locks.request("dibs-migrate", async () => {
      const { raw, now } = await read();
      if (now) return now;
      const moved = migrate(raw);
      await chrome.storage.local.set(moved);
      if (!raw.version) await chrome.storage.local.remove(["clientId", "tmdbKey", "calendarId", "hint", "results"]);
      return moved;
    }) as Promise<Data>;
  },
  save: (part) => chrome.storage.local.set(part),
};

// One change at a time, across the background script and all our pages, so two
// quick clicks can't overwrite each other's work.
export const alone = <T>(work: () => Promise<T>): Promise<T> => navigator.locks.request("dibs", work) as Promise<T>;
