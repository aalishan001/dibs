// Finds release dates in a trailer's title and description.
// All days are plain "YYYY-MM-DD" in Indian time. Date is used only to count.
import platforms from "../data/platforms.json" with { type: "json" };

export type TextDate = {
  day: string;
  precision: "day" | "month";
  sure: boolean; // false: only believe it if another source agrees
  other?: string; // the second reading of a date like 05.06.27
  inTitle: boolean;
  india: boolean; // the words around it name India
  words: string;
};
export type TextDates = { theatre?: TextDate; stream?: TextDate; plain?: TextDate; hint?: string; many?: true }; // many: three or more different days, as in a list of films

const pad = (n: number) => String(n).padStart(2, "0");
const count = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;
export const daysBetween = (from: string, to: string) => count(to) - count(from);
export const addDays = (day: string, n: number) => new Date((count(day) + n) * 86_400_000).toISOString().slice(0, 10);
export const lastOfMonth = (day: string) => {
  const [y, m] = day.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

export function realDay(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1) return null;
  const day = `${y}-${pad(m)}-${pad(d)}`;
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === day ? day : null;
}

// The day it was in India at a given moment, such as YouTube's publish time.
export function indianDay(moment: string | number): string {
  if (typeof moment === "string" && /^\d{4}-\d{2}-\d{2}$/.test(moment)) return moment;
  const ms = typeof moment === "number" ? moment : Date.parse(moment);
  return Number.isNaN(ms) ? "" : new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

const NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])";
const GAP = "[\\s,.-]{0,3}";
const TH = "(?:\\s?(?:st|nd|rd|th))?(?![a-z])";
const YEAR = `(?:${GAP}(?:(20\\d{2})|['\u2019](\\d{2}))(?!\\d))?`;
const DAY_FIRST = new RegExp(`(?<![\\d.:/-])([0-3]?\\d)(?:\\s?(?:st|nd|rd|th))?${GAP}(?:of\\s)?${MONTH}${YEAR}`, "gi");
const MONTH_FIRST = new RegExp(`(?<![a-z])${MONTH}${GAP}([0-3]?\\d)${TH}(?![\\d:])${YEAR}`, "gi");
const MONTH_ONLY = new RegExp(`(?<![a-z])${MONTH}${GAP}(20\\d{2})(?!\\d)`, "gi");
const MONTH_BARE = new RegExp(`(?:in (?:cinemas|theat(?:re|er)s)|releas(?:ing|es) in|arriv(?:ing|es) in|coming|this)(?: this)? ${MONTH}(?!\\s?\\d)`, "gi");
const NUMBERS = /(?<![\d./-])(\d{1,4})\s?([./-])\s?(\d{1,2})\s?\2\s?(\d{4}|\d{2})(?![./-]?\d)/g;
const WEEKDAY = /\b(sun|mon|tue|wed|thu|fri|sat)[a-z]{0,6}[\s,.-]{0,3}$/i;
const LINK = /https?:\/\/\S+|www\.\S+/gi;

const FESTIVAL = /\b(?:this\s)?(?:makar\s)?(pongal|sankranth?i|eid|diwali|deepavali|holi|christmas|xmas|dussehra|dasara|onam|vishu|ugadi|baisakhi|navratri|ganesh chaturthi|republic day|independence day|gandhi jayanti|new year|valentine'?s day)(?![a-z])(?:[\s,'-]{0,3}(20\d{2}))?/i;
const TIME_OF_YEAR = /\b(?:this\s)?(summer|winter|spring|autumn|fall|monsoon)[\s,]{1,2}(?:of\s)?(20\d{2})\b|\bthis (summer|winter|spring|autumn|fall|monsoon)\b/i;

const THEATRE = /\btheat(?:re|er)s?\b|\bcinemas\b|\btheatrical(?:ly)?\b|\bbig screens?\b|\bimax\b|\bpvr\b|\binox\b|\bgrand release\b/i;
const WORLDWIDE = /\bworld\s?wide\b|\bpan[\s-]india\b/i;
const STREAM = new RegExp(`\\bstream(?:s|ing)?\\b|\\bott\\b|\\bdigital premiere\\b|\\ball episodes\\b|${platforms.flatMap((p) => p.words).join("|")}`, "i");
const RELEASE = /\breleas(?:e|es|ing)\b|\barriv(?:e|es|ing)\b|\bcom(?:es|ing)\b|\bout\b|\bfrom\b|\bonly\b|\bhits?\b|\bopens?\b|\bpremieres?\b|\bunleash\w*|\blands?\b|\breturns?\b|\bstarts?\b|\bworld\s?wide\b/i;
const OTHER = /\b(?:trailer|teaser|song|single|lyric\w*|glimpse|album|audio|music|poster|tickets?|bookings?|launch|event|shoot\w*|birthday|born|anniversary|since|established|copyright|contest|giveaway|interview|episode|festival|paid pre\w+|premiere shows?|previews?|premiered|updated?|published|uploaded|subscribe|recorded)\b|\u00a9/i;
const BREAK = /[\n|\u2022\u25cf\u00b7!;\uff5c\u0964]|\.\s/g;
// "Teaser out on" or "Trailer launch": then a day in the title is the video's, not the film's.
const VIDEO_DAY = /\b(?:trailer|teaser|glimpse|first look|poster|song|single|lyric\w*)\b[^|]{0,20}\b(?:out(?! now)|on|from|releas\w*|drops?|launch\w*|coming|tomorrow|today)\b/i;

type Raw = { day: string; month?: true; other?: string; at: number; end: number; year: boolean; first: string };

function rawDates(text: string, published: string): { found: Raw[]; far: Set<Raw> } {
  const found: Raw[] = [];
  const far = new Set<Raw>();
  const broken: { at: number; end: number }[] = []; // impossible days, such as 31 February
  const taken = (at: number, end: number) => [...found, ...broken].some((f) => at < f.end && end > f.at);
  const monthOf = (word: string) => NAMES.indexOf(word.slice(0, 3).toLowerCase()) + 1;
  // "may" and "march" are ordinary words too, so they need a capital letter.
  const ordinary = (word: string) => /^(may|mar|march)$/.test(word);

  const add = (m: RegExpMatchArray, d: number, word: string, y4?: string, y2?: string) => {
    const at = m.index!;
    const end = at + m[0].length;
    if (ordinary(word) || taken(at, end)) return;
    const month = monthOf(word);
    const given = y4 ? Number(y4) : y2 ? 2000 + Number(y2) : 0;
    if (given) {
      const day = realDay(given, month, d);
      if (day) found.push({ day, at, end, year: true, first: m[0] });
      else broken.push({ at, end });
      return;
    }
    // No year: the first such day on or after the day the video came out.
    const start = Number((published || "0").slice(0, 4));
    for (let y = start; start && y <= start + 4; y++) {
      const day = realDay(y, month, d);
      if (!day || day < published) continue;
      const raw: Raw = { day, at, end, year: false, first: m[0] };
      found.push(raw);
      // Nearly a year away usually means it has just passed.
      if (daysBetween(published, day) > 270) far.add(raw);
      return;
    }
  };

  for (const m of text.matchAll(DAY_FIRST)) add(m, Number(m[1]), m[2]!, m[3], m[4]);
  for (const m of text.matchAll(MONTH_FIRST)) add(m, Number(m[2]), m[1]!, m[3], m[4]);

  for (const m of text.matchAll(NUMBERS)) {
    const at = m.index!;
    const end = at + m[0].length;
    if (taken(at, end)) continue;
    const [a, b, c] = [m[1]!, Number(m[3]), m[4]!];
    if (a.length > 2) {
      const day = a.length === 4 && c.length === 2 ? realDay(Number(a), b, Number(c)) : null;
      if (day) found.push({ day, at, end, year: true, first: m[0] });
      continue;
    }
    const y = c.length === 4 ? Number(c) : 2000 + Number(c);
    const dayFirst = realDay(y, b, Number(a));
    const monthFirst = realDay(y, Number(a), b);
    const day = dayFirst ?? monthFirst;
    if (!day) continue;
    const other = dayFirst && monthFirst && dayFirst !== monthFirst ? monthFirst : undefined;
    found.push({ day, ...(other ? { other } : {}), at, end, year: true, first: m[0] });
  }

  for (const m of text.matchAll(MONTH_ONLY)) {
    const [at, end] = [m.index!, m.index! + m[0].length];
    const day = realDay(Number(m[2]), monthOf(m[1]!), 1);
    if (day && !ordinary(m[1]!) && !taken(at, end)) found.push({ day, month: true, at, end, year: true, first: m[0] });
  }
  for (const m of text.matchAll(MONTH_BARE)) {
    const [at, end] = [m.index!, m.index! + m[0].length];
    if (!published || ordinary(m[1]!) || taken(at, end)) continue;
    const y = Number(published.slice(0, 4));
    const first = realDay(y, monthOf(m[1]!), 1)!;
    const day = lastOfMonth(first) < published ? realDay(y + 1, monthOf(m[1]!), 1)! : first;
    found.push({ day, month: true, at, end, year: false, first: m[0] });
  }
  return { found, far };
}

type Scored = TextDate & { place: "theatre" | "stream" | "plain"; score: number };

function read(text: string, published: string, inTitle: boolean): Scored[] {
  const clean = text.replace(LINK, (l) => " ".repeat(l.length));
  const breaks = [...clean.matchAll(BREAK)].map((m) => m.index! + (m[0].length === 1 ? 0 : 1));
  const { found, far } = rawDates(clean, published);
  const out: Scored[] = [];
  for (const f of found) {
    // The words around the date, up to the nearest line end or separator.
    const start = Math.max(f.at - 140, ...breaks.filter((b) => b < f.at).slice(-1).map((b) => b + 1), 0);
    const stop = Math.min(f.end + 90, ...breaks.filter((b) => b >= f.end).slice(0, 1), clean.length);
    let words = clean.slice(start, stop);
    // A date alone on its line belongs with the lines around it.
    const alone = words.replace(f.first, "").replace(/[^\p{L}]/gu, "").length < 4;
    if (alone) {
      const before = clean.slice(Math.max(0, start - 90), start).trim().split("\n").at(-1) ?? "";
      const after = clean.slice(stop, stop + 90).trim().split("\n")[0] ?? "";
      words = `${before} ${words} ${after}`;
    }
    const theatre = THEATRE.test(words);
    const stream = STREAM.test(words);
    const release = RELEASE.test(words);
    // A day with its own place in a title is the film's, unless it is just the day of the upload.
    const film = alone && inTitle && Math.abs(daysBetween(published, f.day)) > 1 && !VIDEO_DAY.test(clean);
    if (OTHER.test(words) && !film && !theatre && !(stream && release)) continue;
    const place = theatre ? "theatre" : stream ? "stream" : WORLDWIDE.test(words) ? "theatre" : "plain";
    const said = WEEKDAY.exec(clean.slice(Math.max(0, f.at - 14), f.at))?.[1]?.toLowerCase();
    const real = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][new Date(`${f.day}T00:00:00Z`).getUTCDay()];
    const cue = place !== "plain" || release;
    // "January 12 Homecoming | Trailer": a title that starts with a day may just be the film's name.
    const name = inTitle && !f.year && !cue && !alone && !clean.slice(0, f.at).trim();
    out.push({
      day: f.day,
      precision: f.month ? "month" : "day",
      sure: (cue || inTitle) && !name && !f.other && !far.has(f) && (!said || !!f.month || said === real),
      ...(f.other ? { other: f.other } : {}),
      inTitle,
      india: /\bindia\b/i.test(words),
      words: words.replace(/\s+/g, " ").trim().slice(0, 160),
      place,
      score: (inTitle ? 4 : 0) + (place !== "plain" ? 3 : release ? 2 : 0) + (f.year ? 1 : 0) + (f.month ? -2 : 0),
    });
  }
  return out;
}

function best(all: Scored[], place: Scored["place"]): TextDate | undefined {
  const mine = all.filter((d) => d.place === place);
  if (!mine.length) return undefined;
  const days = mine.filter((d) => d.precision === "day");
  // A date that names India beats every other one.
  const pool = days.some((d) => d.india) ? days.filter((d) => d.india) : days.length ? days : mine;
  const top = pool.reduce((a, b) => (b.score > a.score ? b : a));
  const rivals = pool.filter((d) => d.day !== top.day && d.other !== top.day && d.score >= top.score - (top.inTitle ? 0 : 1));
  const { place: _, score: __, ...date } = top;
  // The same day said twice, once clearly, settles a doubtful reading.
  const clear = pool.find((d) => !d.other && d.sure && (d.day === top.day || d.day === top.other));
  if (top.other && clear) {
    delete date.other;
    date.day = clear.day;
    date.sure = true;
  }
  if (rivals.length) date.sure = false;
  return date;
}

export function readDates(title: string, description: string, published: string): TextDates {
  const all = [...read(title.slice(0, 300), published, true), ...read(description.slice(0, 10_000), published, false)];
  const out: TextDates = {};
  if (new Set(all.filter((d) => d.precision === "day").map((d) => d.day)).size > 2) out.many = true;
  for (const place of ["theatre", "stream", "plain"] as const) {
    const date = best(all, place);
    if (date) out[place] = date;
  }
  if (!out.theatre && !out.stream && !out.plain?.sure) {
    const text = `${title.slice(0, 300)}\n${description.slice(0, 3000)}`;
    const hint = FESTIVAL.exec(text)?.[0] ?? TIME_OF_YEAR.exec(text)?.[0] ?? /\bcoming soon\b/i.exec(text)?.[0] ?? /\b20[2-9]\d\b/.exec(title)?.[0];
    if (hint) out.hint = hint.trim();
  }
  return out;
}
