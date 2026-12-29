import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkAuthor, findProblems, readWords } from "../scripts/check-public.ts";

// Fakes are joined at run time so this file doesn't trip the check itself.
const j = (...parts: string[]) => parts.join("");
const bad: [string, string][] = [
  ["Google client id", j("123456789012-", "abcdefghijklmnopqrstuvwxyz012345", ".apps.google", "usercontent.com")],
  ["Google client secret", j("GOC", "SPX-", "abcdefghijklmnop")],
  ["Google access token", j("ya", "29.", "a0AbCdEfGhIjKlMn")],
  ["Google refresh token", j("1/", "/0", "abcdefghijklmnopqrstuvwx")],
  ["signed token", j("ey", "JhbGciOiJIUzI1NiJ9", ".", "eyJzdWIiOiIxMjM0In0")],
  ["32-digit hex key", j("0123456789abcdef", "0123456789abcdef")],
  ["private key", j("-----BEGIN ", "RSA PRIVATE", " KEY-----")],
  ["GitHub token", j("gh", "p_", "abcdefghijklmnopqrstuvwxyz")],
  ["email address", j("someone", "@", "example.com")],
  ["phone number", j("98765", " ", "43210")],
  ["phone number", j("+91 ", "98765", "43210")],
  ["local path", j("C:", "\\Users\\", "someone\\file.txt")],
  ["local path", j("/ho", "me/someone/file.txt")],
];

for (const [rule, text] of bad) {
  test(`catches: ${rule} (${text.length} characters)`, () => {
    const found = findProblems("x", `before ${text} after`, []);
    assert.ok(found.some((p) => p.rule === rule), JSON.stringify(found));
    assert.ok(!JSON.stringify(found).includes(text), "the report must not repeat the secret");
  });
}

test("catches private words in any case", () => {
  assert.equal(findProblems("x", "made at EXAMPLECORP", ["examplecorp"]).length, 1);
});

test("leaves ordinary lines alone", () => {
  for (const ok of [
    '"@types/chrome": "0.3.10"',
    "uses: actions/checkout@0123456789abcdef0123456789abcdef01234567",
    "https://www.googleapis.com/auth/calendar.app.created",
    "8 Jan 2027, 27.05.27, 6.18.2027, 1766999999999",
  ]) assert.deepEqual(findProblems("x", ok, ["examplecorp"]), [], ok);
});

test("only the noreply address may be the author", () => {
  assert.equal(checkAuthor("x", j("1+someone", "@users.noreply.", "github.com")).length, 0);
  assert.equal(checkAuthor("x", j("someone", "@", "example.com")).length, 1);
});

test("the word list skips blanks and comments", () => {
  assert.deepEqual(readWords("# note\n\n one \r\ntwo\n"), ["one", "two"]);
});

test("the check passes on its own source", () => {
  for (const f of ["../scripts/check-public.ts", "./check-public.test.ts"]) {
    const text = readFileSync(new URL(f, import.meta.url), "utf8");
    for (const line of text.split("\n")) assert.deepEqual(findProblems(f, line, []), [], line);
  }
});
