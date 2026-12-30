// Tries again after a failure that usually passes: no connection, or a server that
// is busy. Only for long jobs, such as an import. A click fails fast and is saved instead.
export const WAITS = [1000, 2000, 4000, 8000, 16_000]; // doubling, as Google asks
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function passes(e: unknown): boolean {
  const { status, reason } = e as { status?: number; reason?: string };
  return status === 0 || status === 429 || (status ?? 0) >= 500 || (status === 403 && /ratelimit/i.test(reason ?? ""));
}

export async function again<T>(work: () => Promise<T>, waiting: () => void = () => {}, waits = WAITS): Promise<T> {
  for (const ms of waits) {
    try {
      return await work();
    } catch (e) {
      if (!passes(e)) throw e;
      waiting();
      await sleep(ms + Math.random() * Math.min(ms, 1000)); // not all at the same moment
    }
  }
  return work();
}
