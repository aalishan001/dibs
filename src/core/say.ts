// The one short message after a click.
import type { Entry } from "./entry.ts";
import { nameOf, sayDay } from "./events.ts";

export function sayAdded(e: Entry, dateInVideo = true): string {
  const { theatre, premiere, ott } = e.dates;
  const main = theatre ?? premiere ?? ott;
  if (!main) return `${nameOf(e)} is on your list.`;
  if (main.precision === "month") return `Dibs on ${nameOf(e)}: ${sayDay(main.day).slice(4)}. Only the month is out, so this date will move.`;
  // How sure the day is, whenever it rests on one source only.
  const guess = main.status === "india-unconfirmed" ? " India date not confirmed." : !dateInVideo && main.source === "tmdb-in" ? " That date is TMDB's, the video gives none." : e.id.startsWith("yt:") ? " TMDB doesn't list it, so only the video says this." : "";
  if (main === theatre) return `Dibs on ${nameOf(e)}: ${sayDay(main.day)}, theatres.${guess}${ott ? ` ${ott.status === "expected" ? "OTT expected" : `On ${e.platforms[0] ?? "OTT"}`} ${sayDay(ott.day, "short")}.` : ""}`;
  return `Dibs on ${nameOf(e)}: ${sayDay(main.day)}, ${e.platforms[0] ?? "streaming"}.${guess}`;
}
export const sayOttOnly = (e: Entry) => `${nameOf(e)} is in theatres already. ${e.dates.ott?.status === "expected" ? "OTT expected" : `On ${e.platforms[0] ?? "OTT"}`} ${sayDay(e.dates.ott!.day)}.`;
export const sayWaiting = (e: Entry) => `${nameOf(e)} has no date yet${e.hint && !/coming soon/i.test(e.hint) ? ` (${e.hint})` : ""}. It's on your waiting list.`;
export const sayOut = (e: Entry) => `${nameOf(e)} is out now${e.platforms.length ? ` on ${e.platforms[0]}` : ""}. Saved to your list, no event made.`;
export const sayLook = () => `Couldn't be sure which film or date this is. Saved under "Needs a look".`;
export const NOT_TRAILER = "This doesn't look like a trailer. Nothing saved.";
export function sayAlready(e: Entry, moved?: string): string {
  const main = e.dates.theatre ?? e.dates.premiere ?? e.dates.ott;
  if (!main) return sayWaiting(e).replace("It's on", "It's already on");
  const day = main.precision === "month" ? sayDay(main.day, "month") : sayDay(main.day).slice(4);
  return moved ? `${nameOf(e)} moved from ${sayDay(moved, "short")} to ${day}. Your calendar is updated.` : `You already have ${nameOf(e)}: ${day}.`;
}
