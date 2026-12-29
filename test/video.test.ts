import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanVideo } from "../src/video.ts";

test("keeps a normal video", () => {
  const v = { id: "abcdefghi_-", title: "Made Up Film | Trailer", channel: "Made Up", description: "Out 8 January", published: "2026-12-20", addressId: "abcdefghi_-" };
  assert.deepEqual(cleanVideo(v), v);
});

test("drops anything that isn't a video", () => {
  for (const bad of [null, undefined, "x", 1, [], {}, { id: "short" }, { id: "<b>bold</b>" }, { id: { toString: () => "abcdefghi_-" } }]) {
    assert.equal(cleanVideo(bad), null);
  }
});

test("caps long text and ignores fields that aren't text", () => {
  const v = cleanVideo({ id: "abcdefghi_-", title: "x".repeat(1e6), description: "y".repeat(1e6), channel: { a: 1 }, extra: "z" })!;
  assert.deepEqual([v.title.length, v.description.length, v.channel, "extra" in v], [300, 10_000, "", false]);
});
