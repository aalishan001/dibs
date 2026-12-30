import assert from "node:assert/strict";
import { test } from "node:test";
import { readCandidates, readWork } from "../src/tmdb/client.ts";

test("reads a film: Indian dates, platforms, trailers", () => {
  const w = readWork({
    id: 1, title: "Made Up Film", original_title: "Made Up", original_language: "hi", runtime: 120, release_date: "2027-01-01", origin_country: ["IN"],
    genres: [{ name: "Drama" }],
    release_dates: { results: [
      { iso_3166_1: "US", release_dates: [{ type: 3, release_date: "2027-01-01T00:00:00.000Z" }] },
      { iso_3166_1: "IN", release_dates: [{ type: 1, release_date: "2026-12-30T00:00:00.000Z" }, { type: 4, release_date: "2027-03-05T00:00:00.000Z" }, { type: 3, release_date: "2027-01-08T00:00:00.000Z" }] },
    ] },
    videos: { results: [{ site: "YouTube", key: "abc" }, { site: "Vimeo", key: "1" }] },
    "watch/providers": { results: { IN: { flatrate: [{ provider_name: "Somewhere" }] } } },
  }, "movie");
  assert.deepEqual(w, {
    kind: "movie", tmdbId: 1, title: "Made Up Film", original: "Made Up", language: "hi", indian: true, genres: ["Drama"], minutes: 120, world: "2027-01-01",
    india: { theatre: "2027-01-08", digital: "2027-03-05" }, us: { theatre: "2027-01-01" }, platforms: ["Somewhere"], trailers: ["abc"], seasons: [],
  });
});

test("reads a series: seasons without the specials", () => {
  const w = readWork({ id: 2, name: "Made Up Series", original_language: "en", first_air_date: "2025-01-01", seasons: [{ season_number: 0, air_date: "2024-01-01" }, { season_number: 1, air_date: "2025-01-01" }, { season_number: 2, air_date: null }] }, "series");
  assert.deepEqual([w.seasons, w.indian, w.world], [[{ n: 1, day: "2025-01-01" }, { n: 2 }], false, "2025-01-01"]);
});

test("empty and broken answers are empty, not a crash", () => {
  for (const bad of [{}, { genres: "x", videos: null, seasons: {}, release_dates: { results: 5 } }]) assert.deepEqual(readWork(bad, "movie").trailers, []);
  assert.deepEqual(readCandidates(null, "any"), []);
  assert.deepEqual(readCandidates({ results: [{ media_type: "person", id: 1, name: "Someone" }] }, "any"), []);
});

test("search results keep films and series apart", () => {
  const found = readCandidates({ results: [{ media_type: "movie", id: 1, title: "A", release_date: "2027-01-01" }, { media_type: "tv", id: 2, name: "B", first_air_date: "" }] }, "any");
  assert.deepEqual(found.map((c) => [c.kind, c.tmdbId, c.day]), [["movie", 1, "2027-01-01"], ["series", 2, undefined]]);
});
