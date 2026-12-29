import assert from "node:assert/strict";
import { test } from "node:test";
import { authUrl, readRedirect, SCOPE } from "../src/google/auth.ts";
import { eventBody, nextDay } from "../src/google/calendar.ts";

const back = (q: Record<string, string>) => `https://example.chromiumapp.org/#${new URLSearchParams(q)}`;
const good = { state: "s1", access_token: "made-up", expires_in: "3600", scope: SCOPE };

test("asks only for calendars Dibs makes itself", () => {
  const q = new URL(authUrl({ clientId: "c", redirect: "https://r/", state: "s", silent: true })).searchParams;
  assert.equal(q.get("scope"), "https://www.googleapis.com/auth/calendar.app.created");
  assert.equal(q.get("prompt"), "none");
  assert.equal(q.get("include_granted_scopes"), null);
});

test("a normal sign-in does not force prompt=none", () => {
  assert.equal(new URL(authUrl({ clientId: "c", redirect: "https://r/", state: "s", silent: false })).searchParams.get("prompt"), null);
});

test("reads the token and when it runs out", () => {
  assert.deepEqual(readRedirect(back(good), "s1", 1000), { value: "made-up", expiresAt: 3_601_000 });
});

test("refuses an answer to another request, an error, a missing token and a missing permission", () => {
  assert.throws(() => readRedirect(back(good), "s2", 0), /belong/);
  assert.throws(() => readRedirect(back({ state: "s1", error: "interaction_required" }), "s1", 0), /interaction_required/);
  assert.throws(() => readRedirect(back({ ...good, access_token: "" }), "s1", 0), /no token/);
  assert.throws(() => readRedirect(back({ ...good, scope: "openid" }), "s1", 0), /not granted/);
});

test("the next day, across months, years and leap days", () => {
  assert.equal(nextDay("2027-01-08"), "2027-01-09");
  assert.equal(nextDay("2027-12-31"), "2028-01-01");
  assert.equal(nextDay("2028-02-28"), "2028-02-29");
  assert.equal(nextDay("2027-02-28"), "2027-03-01");
});

test("events are all-day, free, and remind at 18:00 the evening before", () => {
  const e = eventBody({ id: "dibsm1t", title: "T", day: "2027-01-08", description: "", hidden: { v: "1" } });
  assert.deepEqual([e.start, e.end, e.transparency], [{ date: "2027-01-08" }, { date: "2027-01-09" }, "transparent"]);
  assert.deepEqual(e.reminders, { useDefault: false, overrides: [{ method: "popup", minutes: 360 }] });
  assert.match(e.id, /^[a-v0-9]{5,1024}$/);
});
