// Turns a video, its text and what TMDB says into one decision.
// The rule that matters most: never wrong quietly. When in doubt, "look".
import { daysBetween, indianDay, lastOfMonth, readDates, type TextDate, type TextDates } from "./dates.ts";
import type { Entry, ReleaseDate, Slot, Video, Work } from "./entry.ts";
import { type Match, seasonFor } from "./match.ts";
import { expectedOtt } from "./ott.ts";
import { channelPlatform, findPlatform, type Parsed } from "./titles.ts";

export type Decision = Pick<Entry, "id" | "kind" | "title" | "season" | "language" | "genres" | "minutes" | "where" | "platforms" | "dates" | "hint"> & {
  result: "dated" | "waiting" | "look" | "out" | "not a trailer";
  matched: boolean;
  dateInVideo: boolean;
  notes: string[]; // for the history: what disagreed, and why it was decided this way
};

// The platform must be named where the text talks about watching. "Amazon Prime Music" under a teaser is about the song.
function platformIn(description: string, inTitle: string | undefined): string | undefined {
  const lines = description.slice(0, 1500).split("\n").filter((l) => /\b(?:only on|streaming|premieres? on|watch .{0,40} on)\b/i.test(l) && !/\b(?:music|songs?|audio|listen|album|jukebox)\b/i.test(l));
  return lines.length ? (inTitle ?? lines.map(findPlatform).find(Boolean)) : undefined;
}

const RUNNING = /\bin (?:cinemas|theat(?:re|er)s) now\b|\b(?:now|running|now running|now playing|now showing) in (?:cinemas|theat(?:re|er)s)\b/i;

type Said = { day: string; precision: "day" | "month" } | undefined;

// Settles a date with two readings (05.06.27). Indians write the day first, Americans the month.
function settle(t: TextDate | undefined, known: (string | undefined)[], indian: boolean, american: boolean): TextDate | undefined {
  if (!t?.other) return t;
  const { other, ...rest } = t;
  const days = [t.day, other];
  const agreed = days.filter((d) => known.includes(d));
  if (agreed.length === 1) return { ...rest, day: agreed[0]!, sure: true };
  if (indian) return { ...rest, sure: true };
  if (american) return { ...rest, day: other, sure: true };
  return t;
}

export function decide(video: Video, parsed: Parsed, match: Match, now: number, text: TextDates = readDates(video.title, video.description, indianDay(video.published))): Decision {
  const today = indianDay(now);
  const checkedAt = new Date(now).toISOString();
  const published = indianDay(video.published) || today;
  const work = match.work;
  const notes: string[] = [];
  const indian = work ? work.indian : parsed.indian;
  const american = work ? work.language === "en" && !work.indian : false;
  const season = work?.kind === "series" ? seasonFor(work, parsed, published) : parsed.season;
  const kind = work?.kind ?? (season ? "series" : "movie");

  const out: Decision = {
    id: work ? (work.kind === "movie" ? `movie:${work.tmdbId}` : `tv:${work.tmdbId}:s${season}`) : `yt:${video.id}`,
    kind,
    title: work?.title || parsed.names[0] || video.title.slice(0, 100),
    ...(kind === "series" && season ? { season } : {}),
    ...((work?.language || parsed.language) ? { language: work?.language || parsed.language! } : {}),
    genres: work?.genres ?? [],
    ...(work?.minutes ? { minutes: work.minutes } : {}),
    where: "unknown",
    platforms: [],
    dates: {},
    result: "look",
    matched: !!work,
    dateInVideo: !!(text.theatre ?? text.stream ?? text.plain),
    notes,
  };

  // No "trailer" in the title is fine if TMDB lists the video, or the text gives a clear release day.
  const clear = [text.theatre, text.stream].find((d) => d?.sure && d.precision === "day");
  if (parsed.not && match.how !== "certain" && !(parsed.not === "no trailer word" && clear)) return { ...out, result: "not a trailer" };
  // A film TMDB doesn't know needs more than a date: the video may be about many films.
  if (!work && ((parsed.not && clear) || parsed.weak || parsed.thin || text.many)) return { ...out, result: "look", ...(clear ? { hint: clear.words } : {}) };

  const known = [work?.india.theatre, work?.india.digital, work?.us.theatre, work?.us.digital, work?.world, ...(work?.seasons.map((s) => s.day) ?? [])];
  const theatreText = settle(text.theatre, known, indian, american);
  const streamText = settle(text.stream, known, indian, american);
  const plainText = settle(text.plain, known, indian, american);

  const channel = channelPlatform(video.channel);
  const named = channel ?? findPlatform(streamText?.words ?? "") ?? (theatreText ? undefined : platformIn(video.description, parsed.platform));
  out.platforms = [...new Set([...(work?.platforms ?? []).map((p) => findPlatform(p) ?? p), ...(named ? [named] : [])])];

  const streaming = kind === "series" || (!theatreText && !work?.india.theatre && !!(named || streamText || work?.india.digital));
  const put = (slot: Slot, d: Said, status: ReleaseDate["status"], source: ReleaseDate["source"]) => {
    if (d) out.dates[slot] = { day: d.day, precision: d.precision, status, source, checkedAt, ...(source === "description" ? { said: published } : {}) };
  };
  const full = (day: string | undefined): Said => (day ? { day, precision: "day" } : undefined);
  // TMDB uses the last day of a year to mean "some time that year".
  const real = (day: string | undefined) => (day?.endsWith("-12-31") && ![theatreText?.day, plainText?.day, streamText?.day].includes(day) ? undefined : day);

  if (streaming) {
    out.where = "streaming";
    const said = streamText ?? plainText;
    const listed = kind === "series" ? real(work?.seasons.find((s) => s.n === season)?.day) : real(work?.india.digital);
    const world = kind === "series" ? undefined : real(work?.us.digital ?? work?.world);
    if (said?.sure) {
      put("premiere", said, "confirmed", "description");
      const theirs = listed ?? world;
      if (theirs && said.precision === "day" && theirs !== said.day) notes.push(`TMDB says ${theirs}, the video says ${said.day}`);
      if (theirs && said.precision === "month" && theirs.slice(0, 7) === said.day.slice(0, 7)) put("premiere", full(theirs), "india-unconfirmed", "tmdb-other");
    } else if (listed) put("premiere", full(listed), kind === "movie" || indian ? "confirmed" : "india-unconfirmed", kind === "movie" ? "tmdb-in" : "tmdb-other");
    else if (world) put("premiere", full(world), "india-unconfirmed", "tmdb-other");
    else if (said) return doubtful(said);
  } else {
    // On a platform's own channel, a later day without the word "theatres" is when it streams.
    const streams = streamText ?? (channel && plainText?.sure && plainText.day > (work?.india.theatre ?? "9") ? plainText : undefined);
    const said = theatreText ?? (plainText?.day === streams?.day ? undefined : plainText);
    const forIndia = !!said && (indian || said.india || /\bindia\b/i.test(video.channel));
    const india = real(work?.india.theatre);
    const world = real(work?.us.theatre ?? work?.world);
    const recent = daysBetween(published, today) <= 30;
    // A new video that is weeks away from TMDB knows better, even if only the name says it's the same film.
    const far = !!said && !!work?.india.theatre && Math.abs(daysBetween(work.india.theatre, said.day)) > 30;
    const fresh = recent && (match.how === "certain" || (match.how === "close" && far));
    // TMDB is plainly behind if its date had passed when a trailer for a later day came out.
    const behind = !!india && !!said && india < published && said.day >= published;
    const theirs = india ?? world;
    if (theirs && said && said.day !== theirs && said.precision === "day") notes.push(`TMDB says ${theirs}${india ? " for India" : ""}, the video says ${said.day}`);

    if (said?.sure && forIndia && said.precision === "day" && (fresh || behind)) put("theatre", said, "confirmed", "description");
    else if (india) put("theatre", full(india), "confirmed", "tmdb-in");
    else if (said?.sure && forIndia) put("theatre", said, "confirmed", "description");
    else if (said?.sure && said.precision === "day" && (!world || recent)) put("theatre", said, "india-unconfirmed", "description");
    else if (world) put("theatre", full(world), "india-unconfirmed", "tmdb-other");
    else if (said?.sure) put("theatre", said, "india-unconfirmed", "description");
    else if (said) return doubtful(said);
    if (out.dates.theatre || work?.india.theatre || theatreText) out.where = "theatre";

    // Streaming after theatres: a real date if there is one, otherwise a guess marked as one.
    const theatre = out.dates.theatre;
    if (theatre?.precision === "day") {
      const digital = real(work?.india.digital);
      if (streams?.sure && streams.day > theatre.day) put("ott", streams, "confirmed", "description");
      else if (digital && digital > theatre.day) put("ott", full(digital), "confirmed", "tmdb-in");
      // "In select theaters" is a streaming film's short run, so the usual wait says nothing.
      else if (!/\bselect\s+(?:\w+\s+)?(?:theat(?:re|er)s|cinemas)\b/i.test(theatreText?.words ?? "")) put("ott", full(expectedOtt(theatre.day, out.language)), "expected", "estimate");
    }
  }

  function doubtful(said: TextDate): Decision {
    notes.push(said.other ? `"${said.words}" could mean ${said.day} or ${said.other}` : `not sure "${said.words}" is the release date`);
    return { ...out, dates: {}, result: "look", hint: said.words };
  }

  // Without a match, only a clear name and a clear date are good enough.
  if (!work && !parsed.names.length) return { ...out, dates: {}, result: "look" };

  // A month-only date sits on the 1st, or on the last day once the 1st has passed.
  for (const slot of ["theatre", "premiere"] as const) {
    const d = out.dates[slot];
    if (d?.precision === "month" && d.day < today) d.day = lastOfMonth(d.day);
  }

  const main = out.dates.theatre ?? out.dates.premiere;
  if (!main) {
    // "Watch now", said by the platform itself. A title gets those words once the film is there.
    const soon = /\b(?:soon|coming|tomorrow)\b/i.test(`${video.title} ${text.hint ?? ""}`);
    if (named && !soon && /\b(?:watch now|now streaming|streaming now|watch (?:it )?on)\b/i.test(video.title)) return { ...out, where: "streaming", result: "out" };
    if (RUNNING.test(`${video.title}\n${video.description.slice(0, 1500)}`)) return { ...out, where: "theatre", result: "out" };
    if (match.how === "unsure") return { ...out, result: "look" };
    return { ...out, result: "waiting", ...(text.hint ? { hint: text.hint } : {}) };
  }
  if (main.day >= today) return { ...out, result: "dated" };
  // Already released: only a streaming date still to come is worth an event.
  const ott = out.dates.ott;
  if (ott && ott.day >= today && (ott.status === "confirmed" || !out.platforms.length)) return { ...out, result: "dated" };
  if (ott?.status === "expected") delete out.dates.ott;
  return { ...out, result: "out" };
}
