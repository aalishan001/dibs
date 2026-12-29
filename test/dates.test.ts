import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, daysBetween, indianDay, lastOfMonth, readDates, realDay } from "../src/core/dates.ts";
import { expectedOtt } from "../src/core/ott.ts";

const read = (text: string, published = "2026-12-20") => {
  const d = readDates("", text, published);
  return d.theatre ?? d.stream ?? d.plain;
};

// [text, day, sure?]
const days: [string, string, boolean?][] = [
  ["In cinemas 8th January 2027", "2027-01-08"],
  ["In Cinemas Jan 8, 2027", "2027-01-08"],
  ["Releasing on January 15, 2027", "2027-01-15"],
  ["In theatres 21st of January, 2027", "2027-01-21"],
  ["IN CINEMAS WORLDWIDE FROM JANUARY 1st 2027.", "2027-01-01"],
  ["In theatres 8 Jan '27", "2027-01-08"],
  ["In cinemas Friday, 8 January", "2027-01-08"],
  ["Only in theaters May 7", "2027-05-07"],
  ["In cinemas 27.05.27", "2027-05-27"],
  ["In cinemas 6.18.2027", "2027-06-18"],
  ["In cinemas 18/06/2027", "2027-06-18"],
  ["In cinemas 08-08-2027", "2027-08-08"],
  ["In cinemas 2027-01-08", "2027-01-08"],
  ["In cinemas 29 February 2028", "2028-02-29"],
  ["Theatrical Release:\n8 January 2027", "2027-01-08"],
  ["8 January 2027\nIn cinemas everywhere", "2027-01-08"],
  ["Watch the official trailer, in theatres April 30, 2027.", "2027-04-30"],
  ["Trailer out on 2 January. In cinemas 15 January 2027.", "2027-01-15"],
  ["In US theaters January 8, 2027 | In India January 15, 2027 in cinemas", "2027-01-15"],
  ["In cinemas 05.06.2027", "2027-06-05", false],
  ["In cinemas Monday, 8 January 2027", "2027-01-08", false], // it's a Friday
  ["In cinemas 8 January 2027 | In theatres 15 January 2027", "2027-01-08", false],
];
for (const [text, day, sure = true] of days) {
  test(`reads: ${text.replace(/\n/g, " / ")}`, () => {
    const d = read(text);
    assert.equal(d?.day, day);
    assert.equal(d?.sure, sure);
    assert.equal(d?.precision, "day");
  });
}

test("no year: the first such day on or after the video, not after today", () => {
  assert.equal(read("In cinemas 6 January", "2026-12-20")?.day, "2027-01-06");
  assert.equal(read("In cinemas December 11", "2026-12-01")?.day, "2026-12-11");
  assert.equal(read("In cinemas 20 December", "2026-12-20")?.day, "2026-12-20");
  assert.equal(read("In cinemas 29 February", "2026-12-20")?.day, "2028-02-29");
});

test("no year and just passed: not trusted, because it would land almost a year late", () => {
  const d = read("In cinemas 18 December", "2026-12-20");
  assert.equal(d?.day, "2027-12-18");
  assert.equal(d?.sure, false);
});

test("two readings of a number date keep both", () => {
  assert.equal(read("In cinemas 05.06.27")?.other, "2027-05-06");
  assert.equal(read("In cinemas 05.06.27. See you on 5 June 2027 in cinemas")?.sure, true);
});

test("a month alone", () => {
  assert.deepEqual([read("In Cinemas January 2027")?.day, read("In Cinemas January 2027")?.precision], ["2027-01-01", "month"]);
  assert.equal(read("In cinemas this March")?.day, "2027-03-01");
});

test("dates that aren't the release", () => {
  for (const text of [
    "Trailer out on 5 January 2027", "First song out 2 January 2027", "Teaser released on 5 December 2026", "Advance booking opens 3 January 2027",
    "Copyright 1 January 2027", "Born 8 January 1990", "https://example.com/2027/01/08/film", "Call 98-12-2027", "Chapters 01:08:27 the end",
    "31 February 2027 in cinemas", "In cinemas 32.13.27", "you may 5 times", "Paid previews on 7 January 2027",
  ]) assert.equal(read(text)?.sure ?? false, false, text);
});

test("festivals and seasons stay words", () => {
  for (const [text, hint] of [["Worldwide from Pongal, 2027.", "Pongal, 2027"], ["In cinemas this Diwali", "this Diwali"], ["Summer 2027", "Summer 2027"], ["Coming soon", "Coming soon"]] as const) {
    const d = readDates("", text, "2026-12-20");
    assert.deepEqual([d.theatre, d.stream, d.plain, d.hint], [undefined, undefined, undefined, hint]);
  }
  assert.equal(readDates("Some Film Official Trailer (2027)", "", "2026-12-20").hint, "2027");
});

test("theatre and streaming dates in one description stay apart", () => {
  const d = readDates("", "In cinemas 8 January 2027\nStreaming on Netflix from 5 March 2027", "2026-12-20");
  assert.deepEqual([d.theatre?.day, d.stream?.day], ["2027-01-08", "2027-03-05"]);
});

test("the day in India when the video came out", () => {
  assert.equal(indianDay("2026-12-27T22:30:14-08:00"), "2026-12-28");
  assert.equal(indianDay("2026-12-27T06:00:00-08:00"), "2026-12-27");
  assert.equal(indianDay("2026-12-27"), "2026-12-27");
  assert.equal(indianDay("nonsense"), "");
});

test("counting days never slips", () => {
  assert.equal(addDays("2027-02-28", 1), "2027-03-01");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(daysBetween("2026-12-31", "2027-01-01"), 1);
  assert.equal(lastOfMonth("2028-02-01"), "2028-02-29");
  assert.equal(realDay(2027, 2, 29), null);
});

test("the usual wait before streaming, by language", () => {
  assert.equal(expectedOtt("2027-01-08", "hi"), "2027-03-05");
  assert.equal(expectedOtt("2027-01-08", "ta"), "2027-02-05");
  assert.equal(expectedOtt("2027-01-08", "en"), "2027-03-05");
  assert.equal(expectedOtt("2027-01-08"), "2027-03-05");
});

test("long hostile text can't freeze it", () => {
  const nasty = [
    "January ".repeat(20_000), "1".repeat(100_000), "8 Jan,.-,.-".repeat(9000), "1.1.1.1.".repeat(12_000), "in cinemas ".repeat(9000),
    " ".repeat(100_000) + "8", "8th of ".repeat(14_000), "||||".repeat(25_000), "https://".repeat(12_000), "\n".repeat(100_000), "\u202e8 January 2027\u0000".repeat(5000),
  ];
  for (const text of nasty) {
    const start = performance.now();
    readDates(text, text, "2026-12-20");
    const ms = performance.now() - start;
    assert.ok(ms < 400, `${JSON.stringify(text.slice(0, 20))} took ${Math.round(ms)} ms`);
  }
});

test("with no publish date, a day without a year is never guessed", () => {
  assert.deepEqual(readDates("Chaar Diwaari | Trailer | In Cinemas 6 January", "", ""), {});
  assert.equal(readDates("Chaar Diwaari | Trailer | In Cinemas 6 January 2027", "", "").theatre?.day, "2027-01-06");
});
