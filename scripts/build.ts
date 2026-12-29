// Builds the extension into dist/ and fails if it is over budget.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { deflateRawSync, gzipSync } from "node:zlib";
import { build } from "esbuild";

// DIST builds somewhere else, so tests can run while dist/ is loaded in a browser.
const dist = process.env.DIST ?? "dist";
if (dist === "dist") rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
const shared = { outdir: dist, entryNames: "[name]", bundle: true, minify: true, target: "chrome120", logLevel: "warning" } as const;
await Promise.all([
  build({ ...shared, format: "esm", entryPoints: ["src/background.ts", "src/pages/settings.ts", "src/pages/list.ts", "src/pages/import.ts"] }),
  // Wrapped, so nothing here can clash with YouTube's own names.
  build({ ...shared, format: "iife", entryPoints: ["src/youtube.ts", "src/reader.ts"] }),
]);
const release = process.argv.includes("--release");
const manifest = JSON.parse(readFileSync("src/manifest.json", "utf8"));
// Tells one development build from the next, so Dibs can notice when the browser still runs an old one.
if (!release) manifest.version_name = `${manifest.version} built ${new Date().toISOString().slice(0, 19)}`;
writeFileSync(`${dist}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
for (const file of readdirSync("src/pages").filter((f) => /\.(html|css|svg)$/.test(f))) copyFileSync(`src/pages/${file}`, `${dist}/${file}`);
for (const size of [16, 32, 48, 128]) copyFileSync(`src/icons/${size}.png`, `${dist}/${size}.png`);

// A private page for measuring accuracy, only where the trailers to check are.
const trailers = "notes/trailers/check.json";
if (existsSync(trailers) && !release) {
  await build({ ...shared, format: "esm", entryPoints: ["test/check/check.ts"] });
  copyFileSync("test/check/check.html", `${dist}/check.html`);
  copyFileSync(trailers, `${dist}/check.json`);
}

const files = readdirSync(dist).filter((name) => !name.startsWith("check.")).map((name) => ({ name, bytes: readFileSync(`${dist}/${name}`) }));
// A zip stores each file deflated plus about 120 bytes of names and headers.
const zipped = files.reduce((sum, f) => sum + deflateRawSync(f.bytes, { level: 9 }).length + 120, 0);
const onYouTube = ["youtube.js", "reader.js"].reduce((sum, f) => sum + gzipSync(readFileSync(`${dist}/${f}`), { level: 9 }).length, 0);

let over = false;
for (const [what, size, limit] of [
  ["whole extension, zipped (estimate)", zipped, 100 * 1024],
  ["both scripts on YouTube, gzipped", onYouTube, 5 * 1024],
] as const) {
  const ok = size <= limit;
  over ||= !ok;
  console.log(`${ok ? "ok  " : "OVER"} ${what}: ${size} of ${limit} bytes`);
}
process.exit(over ? 1 : 0);
