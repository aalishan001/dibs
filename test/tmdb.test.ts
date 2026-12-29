import assert from "node:assert/strict";
import { test } from "node:test";
import { readFilm } from "../src/tmdb/client.ts";

test("reads the Indian dates, platforms and YouTube trailers", () => {
  const film = readFilm({
    id: 1,
    title: "Made Up Film",
    original_language: "hi",
    release_dates: { results: [
      { iso_3166_1: "US", release_dates: [{ type: 3, release_date: "2027-01-01T00:00:00.000Z" }] },
      { iso_3166_1: "IN", release_dates: [{ type: 3, release_date: "2027-01-08T00:00:00.000Z" }] },
    ] },
    videos: { results: [{ site: "YouTube", key: "abc" }, { site: "Vimeo", key: "1" }] },
    "watch/providers": { results: { IN: { flatrate: [{ provider_name: "Somewhere" }] } } },
  });
  assert.deepEqual(film, { id: 1, title: "Made Up Film", language: "hi", india: [{ day: "2027-01-08", type: 3 }], platforms: ["Somewhere"], trailers: ["abc"] });
});

test("a film with nothing filled in is empty, not a crash", () => {
  assert.deepEqual(readFilm({ id: 2 }), { id: 2, title: "", language: "", india: [], platforms: [], trailers: [] });
});
