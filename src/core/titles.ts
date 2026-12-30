// Works out the film or series name from a YouTube title.
import noise from "../data/noise-words.json" with { type: "json" };
import platforms from "../data/platforms.json" with { type: "json" };

export type Parsed = {
  names: string[]; // best guess first
  season?: number;
  year?: number;
  language?: string;
  native?: string; // the language of the title's own script, which a dub label can't fake
  platform?: string;
  indian: boolean;
  not?: "song" | "collection" | "fan made" | "no trailer word";
  thin?: true; // the description says nothing but the title again
  weak?: true; // only words like "in cinemas" suggest a trailer, which a list of releases has too
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const words = (list: string[]) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...list].sort((a, b) => b.length - a.length).map(escape).join("|")})(?![\\p{L}\\p{N}])`, "iu");

const TRAILER = words(noise.trailer);
const NEVER = words(noise.never);
const SONG = words(noise.songs);
const INDIAN = words([...noise.indian, ...Object.keys(noise.languages).filter((l) => !["english", "korean", "japanese"].includes(l))]);
const ABROAD = ["en", "ko", "ja"];
const INDIAN_SCRIPT = /[\u0900-\u0dff]/;
// Scripts that belong to one language. Devanagari is left out: Hindi and Marathi share it.
const SCRIPTS: [RegExp, string][] = [[/[\u0985-\u09b9]/, "bn"], [/[\u0a05-\u0a39]/, "pa"], [/[\u0a85-\u0ab9]/, "gu"], [/[\u0b05-\u0b39]/, "or"], [/[\u0b85-\u0bb9]/, "ta"], [/[\u0c05-\u0c39]/, "te"], [/[\u0c85-\u0cb9]/, "kn"], [/[\u0d05-\u0d39]/, "ml"]];
// What people who cut their own trailers say in the description.
const FAN = /\bfan[\s-]?made\b|\bmash[\s-]?up\b[^\n]{0,30}\b(?:trailer|video)|\bconcept (?:trailer|teaser)\b|\bunofficial (?:trailer|teaser)\b|\bnot (?:an?|the) (?:official|real) (?:trailer|teaser)\b/i;
const before = noise.before.map(escape).join("|");
// "Official Hindi Teaser Trailer 2" and the like, taken out as one piece.
const PHRASE = new RegExp(`(?<![\\p{L}\\p{N}])(?:(?:${before}|${Object.keys(noise.languages).join("|")})\\s+){0,5}(?:${noise.trailer.map(escape).join("|")})(?:\\s+(?:trailer|teaser|video))?(?:\\s*#?\\d{1,2}(?!\\d))?(?![\\p{L}\\p{N}])`, "giu");
const DROP = new RegExp(`^(?:${[...noise.drop, ...Object.keys(noise.languages), ...platforms.flatMap((p) => p.words)].map(escape).join("|")}|\\s|[&,+/-]|20\\d\\d)+$`, "iu");
const NUMBER: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const SEASON = /(?:[\s:,-]*)\b(?:season\s*(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)|s(\d{1,2}))\b(?!\s*(?:e|ep)\s?\d)/i;
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"; // whole words, or "Marco 2" and "Junction 5" would be dates
const DATE_LIKE = new RegExp(`\\b${MONTH}\\b.*\\d|\\d(?:st|nd|rd|th)?.*(?<![a-z])${MONTH}\\b|\\d{1,2}[./-]\\d{1,2}[./-]\\d{2}`, "i");
const RELEASE_LINE = /\b(?:in|only in|only on)\s+(?:select\s+)?(?:cinemas|theat(?:re|er)s)\b|\breleasing\b|\breleases\s+(?:on|in|this|worldwide|today|tomorrow|\d)|\bstreaming\b|\bout (?:now|on)\b|\bpremieres\b|\bonly on\b/i;

// Everything a line that only says when a film comes out is made of.
const WHEN = new RegExp(`(?<![a-z])${MONTH}\\b|\\d+(?:st|nd|rd|th)?|\\b(?:releas\\w*|dates?|out|on|from|in|this|only|now|grand|worldwide|coming|arriving|cinemas|theat(?:re|er)s|streaming|premieres?|pongal|sankranth?i|diwali|eid|christmas)\\b`, "gi");
// "January 12 Homecoming" is a name with a day in it. "Release on 12 January" is not.
const onlyDate = (name: string) => DATE_LIKE.test(name) && name.length < 24 && name.replace(WHEN, " ").replace(/[^\p{L}]/gu, "").length < 4;

// Takes "S3" or "Season Three" out of a name.
export function readSeason(text: string): { season?: number; rest: string } {
  const m = SEASON.exec(text);
  const season = m && (Number(m[1]) || NUMBER[m[1]?.toLowerCase() ?? ""] || Number(m[2]));
  return { rest: text.replace(SEASON, " ").trim(), ...(season ? { season } : {}) };
}

function tidy(part: string): string {
  return part
    .replace(PHRASE, " ")
    .replace(/^[\s:,\-\u2013\u2014.'"\u2018\u2019\u201c\u201d]+|[\s:,\-\u2013\u2014'"\u2018\u2019\u201c\u201d]+$/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function findPlatform(text: string): string | undefined {
  const lower = text.toLowerCase();
  return platforms.find((p) => p.words.some((w) => words([w]).test(lower)))?.name;
}
export function channelPlatform(channel: string): string | undefined {
  const lower = channel.toLowerCase().trim();
  if (/\b(?:studios?|music)\b/.test(lower)) return undefined; // a platform's film studio also makes films for theatres
  return platforms.find((p) => p.channels.some((c) => (c.length < 4 ? lower === c : lower.startsWith(c) || lower.endsWith(c))))?.name;
}

const LANGUAGE = Object.keys(noise.languages).join("|");
// "in Hindi, Tamil & Telugu" says where a film is dubbed, not what it is.
const LANGUAGES = new RegExp(`(?:\\b(?:${LANGUAGE})\\b\\s*(?:,|&|/|\\+|and)+\\s*)+(?:${LANGUAGE})\\b`, "gi");
const PARTS = new RegExp(`\\s*[|\\u2022\\uff5c\\u0964~]\\s*|\\s+[-\\u2013\\u2014]+(?:\\s+|(?=(?:${LANGUAGE})\\b))|\\s*//\\s*`, "iu");
const FILM_IN = new RegExp(`(?:(?<![\\p{L}])(?:latest|new|upcoming|official)?\\s?(${LANGUAGE})\\s?(?:movie|film|cinema|trailer|teaser|glimpse|entertainer|thriller|drama|comedy)|\\blanguage\\s*[:-]\\s*(${LANGUAGE})\\b)`, "giu");

// The language a film is in, from "an upcoming Kannada film" or "#TeluguTrailer". Only if one clearly leads.
function languageIn(description: string, channel: string): string | undefined {
  const seen = [...description.slice(0, 5000).replace(LANGUAGES, " ").matchAll(FILM_IN)].map((m) => (m[1] ?? m[2])!.toLowerCase());
  const own = new RegExp(`\\b(${LANGUAGE})\\b`, "i").exec(channel)?.[1];
  if (own) seen.push(own.toLowerCase(), own.toLowerCase());
  const top = seen.find((l) => seen.filter((x) => x === l).length * 2 > seen.length);
  return top && (noise.languages as Record<string, string>)[top];
}

export function parseTitle(title: string, channel = "", description = ""): Parsed {
  const text = title.slice(0, 300).replace(LINKS, " ").normalize("NFKC");
  const out: Parsed = { names: [], indian: INDIAN.test(`${text} ${channel}`) || INDIAN_SCRIPT.test(text) || INDIAN.test(description.slice(0, 600)) };

  const isTrailer = TRAILER.test(text);
  if (NEVER.test(text)) out.not = "collection";
  else if (!isTrailer && SONG.test(text)) out.not = "song";
  else if (!isTrailer && !RELEASE_LINE.test(text)) out.not = "no trailer word";
  else if (FAN.test(description.slice(0, 5000))) out.not = "fan made";
  else if (!isTrailer) out.weak = true;
  if (description.trim() && plain(description.slice(0, 600)) === plain(text)) out.thin = true;

  const { season } = readSeason(text);
  if (season) out.season = season;
  const year = /(?<!\d)(20[12]\d)(?!\d)/.exec(text);
  if (year) out.year = Number(year[1]);
  const language = Object.entries(noise.languages).find(([name]) => new RegExp(`(?:^|[|(\\[-]|trailer|teaser|\\bin)\\s*(?:official\\s+)?${name}\\b`, "i").test(text) || new RegExp(`\\b${name}\\s+(?:official\\s+)?(?:trailer|teaser)`, "i").test(text));
  const native = SCRIPTS.filter(([script]) => script.test(text)).map(([, l]) => l);
  if (native.length === 1) out.native = native[0]!;
  const code = language?.[1] ?? out.native ?? languageIn(description, channel);
  if (code) out.language = code;
  if (code && !ABROAD.includes(code)) out.indian = true;
  const platform = channelPlatform(channel) ?? findPlatform(text);
  if (platform) out.platform = platform;

  // A name in quotes is the clearest sign there is.
  const quoted = /["\u201c\u2018]([^"\u201c\u201d\u2018\u2019]{2,60})["\u201d\u2019]/u.exec(text)?.[1] ?? /(?:^|[\s|:])'([^'|]{2,60})'(?=$|[\s|:,])/u.exec(text)?.[1];
  const parts = text
    .replace(/[([{][^)\]}]{0,60}[)\]}]/g, " | ") // brackets hold notes, not names
    .split(PARTS);
  for (const part of quoted ? [quoted, ...parts] : parts) {
    if (!part || (RELEASE_LINE.test(part) && DATE_LIKE.test(part))) continue;
    const name = tidy(part.replace(SEASON, " "));
    if (name.length < 1 || !/[\p{L}\p{N}]/u.test(name) || DROP.test(name) || onlyDate(name)) continue;
    if (/^(?:the|a|an|of|by|from|and)$/i.test(name) || plain(name) === plain(channel)) continue;
    if (/^(?:ft|feat|starring|presents|directed by)\b|^@/i.test(name)) continue;
    if (!out.names.includes(name)) out.names.push(name.slice(0, 120));
    if (out.names.length === 3) break;
  }
  return out;
}
const LINKS = /https?:\/\/\S+/gi;

const ROMAN: Record<string, string> = { ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8", ix: "9" };
export function plain(name: string): string {
  const tokens = name
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/&/g, " and ").replace(/['\u2019`]/g, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim().split(" ");
  return tokens
    .map((t, i) => (i > 0 && ROMAN[t]) || (/^(part|chapter|volume|vol|season)$/.test(tokens[i - 1] ?? "") && NUMBER[t] ? String(ROMAN[t] ?? NUMBER[t]) : t))
    .filter((t, i, all) => !(t === "the" && i === 0 && all.length > 1))
    .join(" ");
}

// 1 means the same name. Different numbers ("Golmaal 4", "Golmaal 5") are never close.
export function closeness(a: string, b: string): number {
  const [x, y] = [plain(a), plain(b)];
  if (!x || !y) return 0;
  const [p, q] = [x.replace(/ /g, ""), y.replace(/ /g, "")];
  if (p === q) return 1;
  const digits = (s: string) => (s.match(/\d+/g) ?? []).join();
  const pairs = (s: string) => {
    const map = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) map.set(s.slice(i, i + 2), (map.get(s.slice(i, i + 2)) ?? 0) + 1);
    return map;
  };
  const [m, n] = [pairs(p), pairs(q)];
  let same = 0;
  for (const [k, c] of m) same += Math.min(c, n.get(k) ?? 0);
  let score = (2 * same) / Math.max(1, p.length + q.length - 2);
  if (x.startsWith(`${y} `) || y.startsWith(`${x} `)) score = Math.max(score, 0.8);
  return digits(x) === digits(y) ? score : Math.min(score, 0.5);
}
