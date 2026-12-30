// Made-up trailers against a made-up film database. Every name, channel and id is invented.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readVideo } from "../src/core/brain.ts";
import type { Decision } from "../src/core/decide.ts";
import type { Candidate, Work } from "../src/core/entry.ts";
import type { Lookup } from "../src/core/match.ts";
import { closeness, parseTitle } from "../src/core/titles.ts";

const NOW = Date.parse("2026-12-29T18:30:00+05:30");
const work = (w: Partial<Work> & Pick<Work, "tmdbId" | "title">): Work => ({
  kind: "movie", original: w.title, language: "hi", indian: true, genres: [], india: {}, us: {}, platforms: [], trailers: [], seasons: [], ...w,
});
const DB: Work[] = [
  work({ tmdbId: 1, title: "Chaar Diwaari", india: { theatre: "2027-01-08" }, trailers: ["chaar_offic"] }),
  work({ tmdbId: 2, title: "Neela Aasman", india: { theatre: "2026-12-25" }, trailers: ["neela_offic"] }), // TMDB is behind
  work({ tmdbId: 3, title: "Kadal Kaatru", language: "ta", india: { theatre: "2027-02-12" } }),
  work({ tmdbId: 4, title: "Iron Harbour", language: "en", indian: false, world: "2027-02-05", us: { theatre: "2027-02-05" }, india: { theatre: "2027-02-12" }, trailers: ["harbour_off"] }),
  work({ tmdbId: 5, title: "Paper Moonlight", language: "en", indian: false, world: "2027-06-05", us: { theatre: "2027-05-06" } }),
  work({ tmdbId: 6, title: "Raat Ki Rani" }),
  work({ tmdbId: 7, title: "Dhuaan", india: { theatre: "2009-03-06" } }), // an old film with the same name as a new one
  work({ tmdbId: 8, title: "Parchhai", india: { theatre: "2027-03-05" } }),
  work({ tmdbId: 9, title: "Parchhai", language: "bn", india: { theatre: "2027-04-02" } }), // two at once
  work({ tmdbId: 10, title: "Teen Tigada 3", india: { theatre: "2027-05-28" } }),
  work({ tmdbId: 11, title: "Teen Tigada 2", india: { theatre: "2024-05-28" } }),
  work({ tmdbId: 12, title: "Khamosh Shehar", india: { digital: "2027-01-22" }, platforms: [] }),
  work({ tmdbId: 13, title: "Gaon Express", india: { theatre: "2026-12-04" } }), // in theatres now
  work({ tmdbId: 14, title: "Purani Haveli", india: { theatre: "2026-09-04" }, platforms: ["Netflix"] }),
  work({ tmdbId: 15, title: "Sapno Ka Safar", india: { theatre: "2027-12-31" } }), // a placeholder date
  work({ tmdbId: 16, title: "Mazhai Naal", language: "ta", india: { theatre: "2027-01-14", digital: "2027-02-20" } }),
  work({ tmdbId: 20, kind: "series", title: "Kaali Ghaati", world: "2023-01-10", seasons: [{ n: 1, day: "2023-01-10" }, { n: 2, day: "2027-01-15" }] }),
  work({ tmdbId: 21, kind: "series", title: "Night Ward", language: "en", indian: false, world: "2025-01-09", seasons: [{ n: 1, day: "2025-01-09" }, { n: 2, day: "2026-01-08" }, { n: 3, day: "2027-01-07" }] }),
  work({ tmdbId: 22, kind: "series", title: "Lal Diary", seasons: [{ n: 1 }] }),
  work({ tmdbId: 24, title: "Ticket: Aakhri Local", language: "mr", india: { theatre: "2027-02-19" } }),
  work({ tmdbId: 25, title: "Ticket", india: { theatre: "2014-06-06" } }),
  work({ tmdbId: 23, title: "Harbour", language: "en", indian: false, world: "2011-02-05" }),
  work({ tmdbId: 26, title: "Chhupa Rustam", language: "te", india: { theatre: "2026-12-04" }, platforms: ["Netflix"] }), // left theatres, on its way to a platform
  work({ tmdbId: 27, title: "Meera and Sons", language: "ta", india: { theatre: "2026-12-04" }, trailers: ["meera_offic"], platforms: ["ZEE5"] }),
  ...Array.from({ length: 25 }, (_, i) => work({ tmdbId: 100 + i, title: "Toofan", world: `${1980 + i}-05-01` })), // a name used again and again
  work({ tmdbId: 130, title: "Toofan", language: "te", india: { theatre: "2027-05-27" } }),
  work({ tmdbId: 131, title: "Saaya", language: "ko", indian: false, world: "2027-01-20" }),
  work({ tmdbId: 132, title: "Saaya", language: "en", indian: false, world: "2027-02-20" }),
  work({ tmdbId: 133, title: "Nodi", language: "bn", india: { theatre: "2027-01-22" } }),
  work({ tmdbId: 134, title: "Nodi", language: "hi", india: { theatre: "2027-02-26" } }),
  work({ tmdbId: 136, title: "January 22 Wapsi", india: { theatre: "2027-01-22" } }),
  work({ tmdbId: 135, title: "Kinara", india: { theatre: "2027-10-08" } }),
];
let calls = 0;
const api: Lookup = {
  // Like TMDB: at most 20 results, and only a search by year reaches the ones after that.
  async search(name, kind, year) {
    calls++;
    return DB.filter((w) => (kind === "any" || w.kind === kind) && closeness(name, w.title) >= 0.4 && (!year || [w.india.theatre, w.world].some((d) => d?.startsWith(String(year)))))
      .slice(0, 20)
      .map((w): Candidate => { const day = w.india.theatre ?? w.world; return { kind: w.kind, tmdbId: w.tmdbId, title: w.title, original: w.original, language: w.language, ...(day ? { day } : {}) }; });
  },
  async details(c) { calls++; return DB.find((w) => w.tmdbId === c.tmdbId)!; },
};

type Clip = { id?: string; title: string; about?: string; channel?: string; out?: string };
async function click(c: Clip): Promise<Decision> {
  const v = { id: c.id ?? "unlisted_id", title: c.title, description: c.about ?? "", channel: c.channel ?? "Some Label", published: c.out ?? "2026-12-20T10:00:00-08:00" };
  calls = 0;
  const { decision } = await readVideo(v, api, NOW);
  assert.ok(calls <= 4, `${calls} calls to the film database`);
  return decision;
}

// What we expect: result, then "slot day status" for each date.
const cases: [string, Clip, string, string[], Partial<Decision>?][] = [
  // Dates in the text, film known
  ["listed trailer, same day", { id: "chaar_offic", title: "Chaar Diwaari | Official Trailer | Actor One", about: "In cinemas 8th January 2027" }, "dated", ["theatre 2027-01-08 confirmed", "ott 2027-03-05 expected"], { id: "movie:1" }],
  ["teaser of the same film gets the same id", { id: "chaar_tease", title: "Chaar Diwaari - Official Teaser | Actor One" }, "dated", ["theatre 2027-01-08 confirmed", "ott 2027-03-05 expected"], { id: "movie:1" }],
  ["listed, and newer than the database", { id: "neela_offic", title: "Neela Aasman | Trailer | In Cinemas 22 January 2027" }, "dated", ["theatre 2027-01-22 confirmed", "ott 2027-03-19 expected"], { id: "movie:2" }],
  ["not listed, but the database's day had already passed", { title: "Neela Aasman | New Trailer | In Cinemas 22 January 2027", out: "2026-12-27T10:00:00+05:30" }, "dated", ["theatre 2027-01-22 confirmed", "ott 2027-03-19 expected"]],
  ["Tamil film, shorter wait", { title: "Kadal Kaatru - Official Trailer (Tamil)" }, "dated", ["theatre 2027-02-12 confirmed", "ott 2027-03-12 expected"]],
  ["streaming date already known", { title: "Mazhai Naal Tamil Trailer" }, "dated", ["theatre 2027-01-14 confirmed", "ott 2027-02-20 confirmed"]],
  ["both dates in the text", { title: "Mazhai Naal Trailer", about: "In theatres 14 January 2027. \nStreaming on Netflix from 1 March 2027" }, "dated", ["theatre 2027-01-14 confirmed", "ott 2027-03-01 confirmed"]],
  // Films from elsewhere
  ["the Indian day beats the American one", { id: "harbour_off", title: "Iron Harbour | Official Trailer | In Theaters February 5, 2027" }, "dated", ["theatre 2027-02-12 confirmed", "ott 2027-04-09 expected"], { id: "movie:4" }],
  ["no Indian day yet", { title: "Paper Moonlight - Official Trailer", about: "Only in theaters May 6, 2027" }, "dated", ["theatre 2027-05-06 india-unconfirmed", "ott 2027-07-01 expected"]],
  ["two readings, American film", { title: "Paper Moonlight - Official Trailer - In Theaters 05.06.27" }, "dated", ["theatre 2027-05-06 india-unconfirmed", "ott 2027-07-01 expected"]],
  ["the text names India", { title: "Paper Moonlight - Official Trailer", about: "In US theaters May 6, 2027 | In India May 14, 2027, in cinemas" }, "dated", ["theatre 2027-05-14 confirmed", "ott 2027-07-09 expected"]],
  // Not in the database
  ["small film, clear name and day", { title: "Ghar Wapsi 1947 | Official Trailer | In Cinemas 15 January 2027", channel: "Tiny Films India" }, "dated", ["theatre 2027-01-15 confirmed", "ott 2027-03-12 expected"], { matched: false, title: "Ghar Wapsi 1947" }],
  ["two readings, Indian film", { title: "Ghar Wapsi 1947 Hindi Trailer | In Cinemas 05.06.27" }, "dated", ["theatre 2027-06-05 confirmed", "ott 2027-07-31 expected"]],
  ["two readings, nobody knows whose film", { title: "Quiet Lantern | Official Trailer | In Cinemas 05.06.27" }, "look", []],
  ["27.05.27", { title: "Ghar Wapsi 1947 Title Glimpse", about: "Unleashing worldwide on 27.05.27" , channel: "Tiny Films India" }, "dated", ["theatre 2027-05-27 confirmed", "ott 2027-07-22 expected"]],
  ["6.18.2027", { title: "Quiet Lantern | Official Trailer", about: "In theaters 6.18.2027" }, "dated", ["theatre 2027-06-18 india-unconfirmed", "ott 2027-08-13 expected"]],
  ["no year, December for January", { title: "Quiet Lantern | Official Trailer | Only In Theaters January 15" }, "dated", ["theatre 2027-01-15 india-unconfirmed", "ott 2027-03-12 expected"]],
  ["no year and just passed", { title: "Quiet Lantern | Official Trailer | In Theaters December 11" }, "look", []],
  ["new film, same name as an old one", { title: "Dhuaan | Official Trailer | In Cinemas 5 February 2027", channel: "Tiny Films India" }, "dated", ["theatre 2027-02-05 confirmed", "ott 2027-04-02 expected"], { matched: false }],
  ["the late evening in America is the next day in India", { title: "Quiet Lantern Trailer | In Theaters December 28", out: "2026-12-27T22:30:00-08:00" }, "dated", ["theatre 2026-12-28 india-unconfirmed", "ott 2027-02-22 expected"]],
  // Months, festivals and nothing
  ["month only", { title: "Ghar Wapsi 1947 Trailer | In Cinemas August 2027", channel: "Tiny Films India" }, "dated", ["theatre 2027-08-01 confirmed"]],
  ["month only, and the 1st has passed", { title: "Ghar Wapsi 1947 Trailer | In Cinemas December 2026", channel: "Tiny Films India" }, "dated", ["theatre 2026-12-31 confirmed"]],
  ["month only, but the database knows the day", { title: "Kadal Kaatru Trailer | In Cinemas February 2027" }, "dated", ["theatre 2027-02-12 confirmed", "ott 2027-03-12 expected"]],
  ["Pongal", { title: "Ghar Wapsi 1947 Teaser", about: "Worldwide from Pongal, 2027." }, "waiting", [], { hint: "Pongal, 2027" }],
  ["coming soon", { title: "Raat Ki Rani | Official Teaser", about: "Coming soon" }, "waiting", [], { id: "movie:6", hint: "Coming soon" }],
  ["nothing at all", { title: "Raat Ki Rani | Official Teaser" }, "waiting", [], { id: "movie:6" }],
  ["31 December is a placeholder", { title: "Sapno Ka Safar | Teaser" }, "waiting", [], { id: "movie:15" }],
  ["31 December said out loud is real", { title: "Sapno Ka Safar | Teaser | In Cinemas 31 December 2027" }, "dated", ["theatre 2027-12-31 confirmed", "ott 2028-02-25 expected"]],
  // Streaming and series
  ["film on a platform", { title: "Khamosh Shehar | Official Trailer | Netflix India", about: "Out 22 January, only on Netflix", channel: "Netflix India" }, "dated", ["premiere 2027-01-22 confirmed"], { platforms: ["Netflix"], where: "streaming" }],
  ["platform's date, film not listed", { title: "Quiet Lantern | Official Trailer | Prime Video India", about: "Official Release Date - January 8, 2027 on Prime Video India", channel: "Prime Video India" }, "dated", ["premiere 2027-01-08 confirmed"], { platforms: ["Prime Video"] }],
  ["new season, from the database", { title: "Kaali Ghaati Season 2 | Official Trailer | Sony LIV" , channel: "Sony LIV" }, "dated", ["premiere 2027-01-15 confirmed"], { id: "tv:20:s2", season: 2, platforms: ["Sony LIV"] }],
  ["new season, in the text", { title: "Night Ward S3 | Trailer", about: "Streaming on JioHotstar from 8 January" }, "dated", ["premiere 2027-01-08 confirmed"], { id: "tv:21:s3", season: 3, platforms: ["JioHotstar"] }],
  ["Season Three in words", { title: "Night Ward: Season Three | Official Trailer" }, "dated", ["premiere 2027-01-07 india-unconfirmed"], { id: "tv:21:s3" }],
  ["season missing from the title", { title: "Night Ward | Official Trailer" }, "dated", ["premiere 2027-01-07 india-unconfirmed"], { id: "tv:21:s3" }],
  ["a season nobody has listed yet", { title: "Kaali Ghaati Season 3 | Official Announcement" }, "waiting", [], { id: "tv:20:s3", season: 3 }],
  ["first season with no date", { title: "Lal Diary | Teaser | ZEE5", channel: "ZEE5" }, "waiting", [], { platforms: ["ZEE5"] }],
  // Already out
  ["in theatres now, streaming still to come", { title: "Gaon Express | Trailer", out: "2026-11-20T10:00:00+05:30" }, "dated", ["theatre 2026-12-04 confirmed", "ott 2027-01-29 expected"]],
  ["out, and on a platform", { title: "Purani Haveli | Trailer", out: "2026-08-20T10:00:00+05:30" }, "out", ["theatre 2026-09-04 confirmed"], { platforms: ["Netflix"] }],
  ["an old trailer with an old date", { title: "Quiet Lantern S2 | Official Trailer", about: "Streaming on Netflix from 24 September", channel: "Netflix India", out: "2021-09-09T10:00:00+05:30" }, "out", ["premiere 2021-09-24 confirmed"]],
  // Not sure
  ["two films with one name at once", { title: "Parchhai | Official Teaser" }, "look", []],
  ["two films with one name, but only one has that day", { title: "Parchhai | Official Teaser | In Cinemas 5 March 2027", channel: "Tiny Films India" }, "dated", ["theatre 2027-03-05 confirmed", "ott 2027-04-30 expected"], { id: "movie:8" }],
  ["two films with one name, and neither has that day", { title: "Parchhai | Official Teaser | In Cinemas 19 March 2027", channel: "Tiny Films India" }, "dated", ["theatre 2027-03-19 confirmed", "ott 2027-05-14 expected"], { matched: false }],
  ["part 3 is not part 2", { title: "Teen Tigada 3 - Trailer" }, "dated", ["theatre 2027-05-28 confirmed", "ott 2027-07-23 expected"], { id: "movie:10" }],
  ["part 4 is neither", { title: "Teen Tigada 4 - Teaser" }, "waiting", [], { matched: false }],
  ["a shorter name is not the same film", { title: "Harbour Lights | Trailer | In Theaters March 5, 2027" }, "dated", ["theatre 2027-03-05 india-unconfirmed", "ott 2027-04-30 expected"], { matched: false }],
  ["two different days in the text", { title: "Quiet Lantern | Trailer", about: "In cinemas 8 January 2027\nIn theatres 15 January 2027" }, "look", []],
  ["the weekday doesn't fit", { title: "Quiet Lantern | Trailer", about: "In cinemas Monday, 8 January 2027" }, "look", []],
  // Found on real trailers, retold with made-up films
  ["a name in two halves", { title: "Ticket - Aakhri Local Official Trailer | Actor One, Actor Two" }, "dated", ["theatre 2027-02-19 confirmed", "ott 2027-04-16 expected"], { id: "movie:24" }],
  ["the language is only in the hashtags", { title: "Neer Kuzhi Official Trailer | Actor One", about: "Releasing worldwide at cinemas near you on Jan 1st, 2027!\n\n#NeerKuzhi #ActorOne #LatestTeluguTrailers" }, "dated", ["theatre 2027-01-01 confirmed", "ott 2027-01-29 expected"], { language: "te" }],
  ["the language is only in a sentence", { title: "Neer Kuzhi Official Teaser", about: "The teaser of the upcoming Kannada entertainer Neer Kuzhi. In cinemas from 22-Jan-2027!" }, "dated", ["theatre 2027-01-22 confirmed", "ott 2027-02-19 expected"], { language: "kn" }],
  ["a list of dubs is not the film's language", { title: "Quiet Lantern | Official Trailer", about: `${"The story of a small town and its lighthouse. ".repeat(15)}\nOnly in theaters March 5, 2027, in English, Hindi, Tamil & Telugu cinemas` }, "dated", ["theatre 2027-03-05 india-unconfirmed", "ott 2027-04-30 expected"]],
  ["glimps, as some spell it", { title: "NEER KUZHI GLIMPS| Actor One | Kannada Movie 2027", about: "Coming soon" }, "waiting", [], { hint: "Coming soon", language: "kn" }],
  ["a music service is not where the film streams", { title: "Neer Kuzhi Official Teaser | Actor One", about: "To listen on your favourite music streaming platform\nAmazon Prime Music: https://music.example/1" }, "waiting", [], { platforms: [] }],
  ["a list of the month's releases", { title: "January 2027 Releases: Theatre and OTT | Film Chatter", about: "Everything coming in January on Netflix, JioHotstar and in theatres." }, "not a trailer", []],
  ["a list of releases with a day in its title", { title: "8 January 2027 OTT and theatre picks | Film Chatter", about: "What to watch." }, "look", []],
  ["many films and many days", { title: "Trailers | Coming to cinemas in January", about: "Film A in cinemas 1 January 2027\nFilm B in cinemas 8 January 2027\nFilm C in cinemas 14 January 2027" }, "look", []],
  ["a list of films, with words a trailer has too", { title: "New films in cinemas January 2027 | Film Chatter" }, "look", []],
  ["a release poster for a film TMDB knows", { title: "Chaar Diwaari | In Cinemas 8 January 2027" }, "dated", ["theatre 2027-01-08 confirmed", "ott 2027-03-05 expected"], { id: "movie:1" }],
  ["many days under one unknown name", { title: "January Dhamaka | Official Promo", about: "In cinemas 1 January 2027\nIn cinemas 8 January 2027, only in cinemas, grand release in theatres\nIn cinemas 14 January 2027" }, "look", []],
  // The second round of real trailers, retold the same way
  ["left theatres, and the platform names the day", { title: "Chhupa Rustam | Official Trailer | Netflix India", about: "Watch Chhupa Rustam on Netflix, out 31 December in Telugu, Tamil and Hindi.", channel: "Netflix India" }, "dated", ["theatre 2026-12-04 confirmed", "ott 2026-12-31 confirmed"], { platforms: ["Netflix"] }],
  ["the platform's day is not the theatre day", { id: "meera_offic", title: "Meera and Sons | Official Trailer | Tamil ZEE5 | Premieres 15th January", about: "Streaming from 15th January, only on ZEE5.", channel: "ZEE5", out: "2026-12-26T10:00:00+05:30" }, "dated", ["theatre 2026-12-04 confirmed", "ott 2027-01-15 confirmed"]],
  ["the same with a space in the channel's name, and the day only in the title", { id: "meera_offic", title: "Meera and Sons | Official Trailer | Tamil | Premieres 15th January", channel: "Zee 5", out: "2026-12-26T10:00:00+05:30" }, "dated", ["theatre 2026-12-04 confirmed", "ott 2027-01-15 confirmed"]],
  ["a day with its own place in the title", { title: "Ghar Wapsi - Official Teaser | Director One \u0964 Some Label \u0964 Actor One | 14 January 2027", channel: "Tiny Films India", out: "2026-11-01T10:00:00+05:30" }, "dated", ["theatre 2027-01-14 confirmed", "ott 2027-03-11 expected"], { title: "Ghar Wapsi" }],
  ["a day in the title that is only the upload's", { title: "Ghar Wapsi - Official Teaser | Hindi | 20 December 2026", out: "2026-12-20T10:00:00+05:30" }, "waiting", []],
  ["a day in the title that is the trailer's", { title: "Ghar Wapsi | Hindi Trailer out on | 4 January 2027", out: "2026-12-20T10:00:00+05:30" }, "waiting", []],
  ["watch now, from the platform", { title: "Lal Kothi | Official Trailer | ZEE5 Original | Watch Now", about: "Watch Lal Kothi, full series here", channel: "ZEE5" }, "out", [], { platforms: ["ZEE5"] }],
  ["watch on a platform, soon", { title: "Lal Kothi | Official Trailer | Watch on ZEE5 | Coming Soon", channel: "ZEE5" }, "waiting", []],
  ["watch now, from someone who isn't a platform", { title: "Lal Kothi | Official Trailer | Watch Now", channel: "Tiny Films India" }, "waiting", []],
  ["a studio named after its platform makes films for theatres", { title: "Raat Ki Rani | Teaser | In Cinemas January 2027", channel: "hoichoi studios" }, "dated", ["theatre 2027-01-01 confirmed"], { platforms: [] }],
  ["a new film with a name used many times", { title: "Toofan Title Glimpse (Telugu) | Actor One", about: "Unleashing worldwide on 27.05.27" }, "dated", ["theatre 2027-05-27 confirmed", "ott 2027-06-24 expected"], { id: "movie:130" }],
  ["Bengali script, and only foreign films with that name", { title: "Saaya (\u099b\u09be\u09af\u09bc\u09be) | Teaser | Actor One" }, "waiting", [], { matched: false, language: "bn" }],
  ["Bengali script picks the Bengali film", { title: "Nodi (\u09a8\u09a6\u09c0) | Teaser | Actor One" }, "dated", ["theatre 2027-01-22 confirmed", "ott 2027-03-19 expected"], { id: "movie:133" }],
  ["the same name, but months apart", { title: "Kinara | Official Trailer | In Cinemas 8 January 2027", channel: "Tiny Films India" }, "dated", ["theatre 2027-01-08 confirmed", "ott 2027-03-05 expected"], { matched: false }],
  ["a new trailer moves the day by weeks", { title: "Chaar Diwaari | New Trailer | In Cinemas 19 February 2027" }, "dated", ["theatre 2027-02-19 confirmed", "ott 2027-04-16 expected"], { id: "movie:1" }],
  ["a streaming film's short run in a few theatres", { title: "Paper Moonlight Official Trailer", about: "In select theaters : May 6" }, "dated", ["theatre 2027-05-06 india-unconfirmed"]],
  ["nobody knows it, and the description only repeats the title", { title: "DHAMAAL GHAR 5 OFFICIAL TRAILER | Hindi Movie Trailer | IN THEATER 31 Dec 2027", about: "DHAMAAL GHAR 5 OFFICIAL TRAILER | Hindi Movie Trailer | IN THEATER 31 Dec 2027", channel: "Some Fan" }, "look", []],
  ["the same laziness about a film TMDB knows is fine", { title: "Chaar Diwaari Official Trailer | Actor One", about: "Chaar Diwaari Official Trailer | Actor One" }, "dated", ["theatre 2027-01-08 confirmed", "ott 2027-03-05 expected"]],
  ["fan-made, but only the description admits it", { title: "RAAT KI RANI - OFFICIAL TRAILER | Actor One | 2027", about: "On this channel I make mashup / fan-made / concept trailer videos." }, "not a trailer", []],
  ["TMDB lists the trailer, so a line about fan-made copies doesn't matter", { id: "chaar_offic", title: "Chaar Diwaari | Official Trailer", about: "Beware of fan-made copies." }, "dated", ["theatre 2027-01-08 confirmed", "ott 2027-03-05 expected"]],
  // The third round
  ["in cinemas now, and nobody says since when", { title: "FIRANGI PANI Official Trailer | Actor One, Actor Two | In Cinemas Now", about: "Running in cinemas near you.", channel: "Tiny Films India" }, "out", [], { where: "theatre", title: "FIRANGI PANI" }],
  ["a film with a day in its name", { title: "January 22 Wapsi Official Trailer | Actor One | Actor Two" }, "dated", ["theatre 2027-01-22 confirmed", "ott 2027-03-19 expected"], { id: "movie:136" }],
  ["a day in the name is not a release day", { title: "March 21 Junction | Official Trailer | Actor One", channel: "Tiny Films India" }, "look", [], { title: "March 21 Junction" }],
  ["but with release words, or in its own place, it is", { title: "21 March Release | Neeli Nadi Trailer | Actor One", channel: "Tiny Films India" }, "dated", ["theatre 2027-03-21 confirmed", "ott 2027-05-16 expected"], { title: "Neeli Nadi" }],
  ["a name that only starts like a month", { title: "Marcoli 2 | Official Teaser | In Cinemas 15 January 2027", channel: "Tiny Films India" }, "dated", ["theatre 2027-01-15 confirmed", "ott 2027-03-12 expected"], { title: "Marcoli 2" }],
  ["a day written as one word is still not a name", { title: "Trailer 25January | Neeli Nadi | Actor One", about: "In cinemas 25 January 2027", channel: "Tiny Films India" }, "dated", ["theatre 2027-01-25 confirmed", "ott 2027-03-22 expected"], { title: "Neeli Nadi" }],
  ["the language stuck to the name", { title: "Official Trailer | Pitaji -Kannada | Actor One", about: "IN CINEMAS 1ST JANUARY" }, "dated", ["theatre 2027-01-01 confirmed", "ott 2027-01-29 expected"], { title: "Pitaji", language: "kn" }],
  // Not trailers
  ["a song", { title: "Dil Ka Safar - Full Video Song | Chaar Diwaari | Singer Two", about: "In cinemas 8 January 2027" }, "not a trailer", []],
  ["a lyric video", { title: "Tum Ho (Lyrical) | Chaar Diwaari" }, "not a trailer", []],
  ["a jukebox", { title: "Chaar Diwaari Audio Jukebox" }, "not a trailer", []],
  ["a collection", { title: "THE BEST UPCOMING MOVIES 2027 (Trailers)" }, "not a trailer", []],
  ["a top ten", { title: "Top 10 Trailers of the Week" }, "not a trailer", []],
  ["a fan-made trailer", { title: "Chaar Diwaari 2 | Fan Made Trailer | In Cinemas 8 January 2028" }, "not a trailer", []],
  ["a concept trailer", { title: "Iron Harbour 2 - Concept Trailer (2028)" }, "not a trailer", []],
  ["a reaction", { title: "Chaar Diwaari Trailer REACTION!!" }, "not a trailer", []],
  ["a review", { title: "Chaar Diwaari Trailer Review and Breakdown" }, "not a trailer", []],
  ["a product ad", { title: "Introducing the new Zephyr Phone 9", about: "Order from 8 January 2027" }, "not a trailer", []],
  ["a video about something else", { title: "I cooked rice for 30 days" }, "not a trailer", []],
  ["a song in the film's name is fine", { title: "Songs of Rain | Official Trailer | In Cinemas 8 January 2027", channel: "Tiny Films India" }, "dated", ["theatre 2027-01-08 confirmed", "ott 2027-03-05 expected"], { title: "Songs of Rain" }],
  // Awkward titles
  ["brackets and quality tags", { title: "CHAAR DIWAARI (Official Trailer) [4K] | Hindi" }, "dated", ["theatre 2027-01-08 confirmed", "ott 2027-03-05 expected"], { id: "movie:1" }],
  ["name after the tag", { title: "Official Trailer: Chaar Diwaari | Actor One" }, "dated", ["theatre 2027-01-08 confirmed", "ott 2027-03-05 expected"], { id: "movie:1" }],
  ["the name in quotes", { title: "Actor One's 'Chaar Diwaari' Trailer" }, "dated", ["theatre 2027-01-08 confirmed", "ott 2027-03-05 expected"], { id: "movie:1" }],
  ["the label's name first", { title: "Some Label | Chaar Diwaari | Trailer 2" }, "dated", ["theatre 2027-01-08 confirmed", "ott 2027-03-05 expected"], { id: "movie:1" }],
  ["hashtags and emoji", { title: "🔥 Chaar Diwaari Trailer 🔥 | #ChaarDiwaari #ActorOne" }, "dated", ["theatre 2027-01-08 confirmed", "ott 2027-03-05 expected"], { id: "movie:1" }],
  // Hostile
  ["markup is only text", { title: "<img src=x onerror=alert(1)> | Official Trailer | In Cinemas 8 January 2027" }, "dated", ["theatre 2027-01-08 india-unconfirmed", "ott 2027-03-05 expected"], { matched: false }],
  ["no usable name", { title: "Official Trailer | In Cinemas 8 January 2027" }, "look", []],
  ["empty title", { title: "" }, "not a trailer", []],
  ["a very long title", { title: `${"Chaar Diwaari ".repeat(500)}Trailer` }, "not a trailer", []],
];

for (const [name, clip, result, dates, more] of cases) {
  test(name, async () => {
    const d = await click(clip);
    assert.equal(d.result, result, JSON.stringify(d));
    assert.deepEqual(Object.entries(d.dates).map(([slot, x]) => `${slot} ${x!.day} ${x!.status}`), dates, JSON.stringify(d.notes));
    for (const [k, v] of Object.entries(more ?? {})) assert.deepEqual(d[k as keyof Decision], v, k);
  });
}

test("there are at least 60 examples", () => assert.ok(cases.length >= 60, String(cases.length)));

test("a month-only date says so", async () => {
  assert.equal((await click({ title: "Ghar Wapsi 1947 Trailer | In Cinemas August 2027" })).dates.theatre?.precision, "month");
});

test("when the video and the database disagree, the history keeps both", async () => {
  const d = await click({ id: "harbour_off", title: "Iron Harbour | Official Trailer | In Theaters February 5, 2027" });
  assert.match(d.notes.join(), /2027-02-12 for India.*2027-02-05/);
});

test("hostile titles can't freeze it", () => {
  for (const text of ["official ".repeat(12_000), "(".repeat(100_000), "| ".repeat(50_000), "'".repeat(100_000), "season ".repeat(14_000), "hindi trailer ".repeat(7000)]) {
    const start = performance.now();
    parseTitle(text, text, text);
    closeness(text.slice(0, 300), "Chaar Diwaari");
    assert.ok(performance.now() - start < 200, JSON.stringify(text.slice(0, 12)));
  }
});
