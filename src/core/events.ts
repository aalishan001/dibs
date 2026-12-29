// What an entry looks like in Google Calendar.
import type { Entry, ReleaseDate, Slot } from "./entry.ts";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function sayDay(day: string, form: "full" | "short" | "month" = "full"): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  if (form === "month") return `${MONTHS[m - 1]} ${y}`;
  const short = `${d} ${MONTHS[m - 1]}`;
  return form === "short" ? short : `${DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${short} ${y}`;
}

export const nameOf = (e: Pick<Entry, "title" | "season">) => `${e.title}${e.season ? ` S${e.season}` : ""}`;

// Built from the entry's own id, so a second click can't make a second event.
// Google allows only the letters a to v and digits.
export function eventId(entryId: string, slot: Slot): string {
  const end = { theatre: "t", ott: "o", premiere: "p" }[slot];
  const movie = /^movie:(\d+)$/.exec(entryId);
  if (movie) return `dibsm${movie[1]}${end}`;
  const tv = /^tv:(\d+):s(\d+)$/.exec(entryId);
  if (tv) return `dibss${tv[1]}s${tv[2]}${end}`;
  return `dibsu${[...entryId.replace(/^yt:/, "")].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("")}${end}`;
}

export function eventTitle(e: Entry, slot: Slot, d: ReleaseDate): string {
  if (d.precision === "month") return `${nameOf(e)} · ${sayDay(d.day, "month")} (date not final)`;
  if (d.status === "expected") return `${nameOf(e)} · OTT (expected)`;
  const where = slot === "theatre" ? "Theatres" : e.platforms[0] ?? "OTT";
  return `${nameOf(e)} · ${where}${d.status === "india-unconfirmed" ? " (India date not confirmed)" : ""}`;
}

const LANGUAGE: Record<string, string> = { hi: "Hindi", ta: "Tamil", te: "Telugu", ml: "Malayalam", kn: "Kannada", bn: "Bengali", mr: "Marathi", pa: "Punjabi", gu: "Gujarati", or: "Odia", as: "Assamese", bho: "Bhojpuri", ur: "Urdu", en: "English", ko: "Korean", ja: "Japanese" };
export const languageName = (code?: string) => (code ? LANGUAGE[code] ?? code : "");
export const SOURCE: Record<ReleaseDate["source"], string> = {
  "tmdb-in": "TMDB, India", "tmdb-other": "TMDB, another country", description: "the trailer's own text", estimate: "a guess from the usual gap after theatres", manual: "set by you", calendar: "your calendar",
};
export const CHECKED = "Last checked: ";

export function tmdbLink(id: string): string | undefined {
  const m = /^(movie|tv):(\d+)(?::s(\d+))?$/.exec(id);
  return m ? `https://www.themoviedb.org/${m[1]}/${m[2]}${m[3] ? `/season/${m[3]}` : ""}` : undefined;
}

export function eventText(e: Entry, slot: Slot, d: ReleaseDate): string {
  const link = tmdbLink(e.id);
  return [
    `${e.kind === "series" ? "Series" : "Film"}${languageName(e.language) ? `, ${languageName(e.language)}` : ""}${e.genres.length ? `, ${e.genres.join(", ")}` : ""}${e.minutes ? `, ${e.minutes} min` : ""}`,
    slot === "theatre" ? "In theatres" : e.platforms.length ? `Streaming: ${e.platforms.join(", ")}` : "Streaming: platform not known yet",
    ...(d.status === "expected" ? ["This date is a guess. Dibs will correct it when the real one is known."] : []),
    ...(d.status === "india-unconfirmed" ? ["The date for India is not confirmed yet."] : []),
    ...(e.videos.length ? [`Trailer: https://www.youtube.com/watch?v=${e.videos.at(-1)}`] : []),
    ...(link ? [`Film details from TMDB: ${link}`] : []),
    ...(e.platforms.length && link ? ["Streaming platforms from JustWatch"] : []),
    `Date from: ${SOURCE[d.source]}`,
    `${CHECKED}${sayDay(d.checkedAt.slice(0, 10))}`,
  ].join("\n");
}

// A short fingerprint of what we wrote, to notice later if the user changed it.
export function fingerprint(day: string, title: string, text: string): string {
  let h = 5381;
  for (const c of text.split("\n").filter((l) => !l.startsWith(CHECKED)).join("\n").trim()) h = ((h * 33) ^ c.codePointAt(0)!) >>> 0;
  return `${day}|${title}|${h.toString(36)}`;
}
