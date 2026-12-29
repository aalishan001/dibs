// Looks at everything a push would make public: each commit that is not on
// the remote yet, its message, its author and its file names.
// Words that must stay private live in notes/private-words.txt, which is not in the repo.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { userInfo } from "node:os";

export type Problem = { where: string; rule: string; seen: string };

const NOREPLY = /^[\w.+-]+@users\.noreply\.github\.com$/;
const WORDS_FILE = "notes/private-words.txt";

const RULES: [string, RegExp][] = [
  ["Google client id", /\d{6,}-[a-z0-9]{20,}\.apps\.googleusercontent\.com/i],
  ["Google client secret", /GOCSPX-[\w-]{10,}/],
  ["Google access token", /ya29\.[\w-]{10,}/],
  ["Google refresh token", /\b1\/\/0[\w-]{20,}/],
  ["Google API key", /AIza[\w-]{30,}/],
  ["signed token", /eyJ[\w-]{10,}\.[\w-]{10,}/],
  ["32-digit hex key", /\b[0-9a-f]{32}\b/i],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY/],
  ["GitHub token", /gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}/],
  ["email address", /[\w.+-]+@[\w-]+(\.[\w-]+)*\.[a-z]{2,}\b/i],
  ["phone number", /(?<![\w.])(\+\d{1,3}[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?![\w.])/],
  ["local path", /\b[a-z]:[\\/]+users[\\/]|\/c\/users\/|\/(home|Users)\/\w+/i],
];

// Shows enough to find the problem without printing the secret again.
const mask = (s: string) => (s.length <= 6 ? "***" : `${s.slice(0, 3)}***(${s.length} characters)`);

export function findProblems(where: string, text: string, privateWords: string[]): Problem[] {
  const found: Problem[] = [];
  for (const [rule, pattern] of RULES) {
    const hit = pattern.exec(text);
    if (hit) found.push({ where, rule, seen: mask(hit[0]) });
  }
  const lower = text.toLowerCase();
  for (const word of privateWords) {
    if (lower.includes(word.toLowerCase())) found.push({ where, rule: "private word", seen: mask(word) });
  }
  return found;
}

export function readWords(text: string): string[] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
}

export function checkAuthor(where: string, email: string): Problem[] {
  return NOREPLY.test(email) ? [] : [{ where, rule: "author is not the noreply address", seen: mask(email) }];
}

const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

function checkCommit(hash: string, words: string[]): { problems: Problem[]; binaries: string[] } {
  const short = hash.slice(0, 7);
  const [author = "", committer = "", ...message] = git("show", "-s", "--format=%ae%n%ce%n%B", hash).split("\n");
  const problems = [
    ...checkAuthor(`${short} author`, author),
    ...checkAuthor(`${short} committer`, committer),
    ...findProblems(`${short} message`, message.join("\n"), words),
  ];
  const binaries: string[] = [];
  let file = "";
  const diff = git("show", "--format=", "--no-color", "--no-ext-diff", "--unified=0", "-m", hash);
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      file = line.slice(line.lastIndexOf(" b/") + 3);
      problems.push(...findProblems(`${short} file name`, file, file === ".gitignore" ? [] : words));
    } else if (line.startsWith("Binary files ")) {
      binaries.push(file);
    } else if (line.startsWith("+") && !line.startsWith("+++ ")) {
      // .gitignore has to name the private files it keeps out.
      problems.push(...findProblems(`${short} ${file}`, line.slice(1), file === ".gitignore" ? [] : words));
    }
  }
  return { problems, binaries };
}

function main(): number {
  if (!existsSync(WORDS_FILE)) {
    console.error(`FAIL: ${WORDS_FILE} is missing, so private words can't be checked.`);
    return 1;
  }
  const words = [...readWords(readFileSync(WORDS_FILE, "utf8")), userInfo().username];
  const commits = git("rev-list", "HEAD", "--not", "--remotes=origin").split("\n").filter(Boolean);
  const results = commits.map((c) => checkCommit(c, words));
  const problems = results.flatMap((r) => r.problems);
  for (const p of problems) console.error(`FAIL ${p.where}: ${p.rule} ${p.seen}`);
  for (const b of new Set(results.flatMap((r) => r.binaries))) console.log(`LOOK AT THIS YOURSELF: ${b} is not text`);
  console.log(`${commits.length} commits checked against ${RULES.length} patterns and ${words.length} private words: ${problems.length} problems`);
  return problems.length ? 1 : 0;
}

if (import.meta.main) process.exit(main());
