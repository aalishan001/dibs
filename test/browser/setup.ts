// What both browser tests share.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { startBrave } from "./brave.ts";

export const results: { ok: boolean; name: string; detail: string }[] = [];
export async function check(name: string, work: () => Promise<string>) {
  const start = Date.now();
  let ok = true;
  let detail: string;
  try { detail = await work(); } catch (e) { ok = false; detail = String(e instanceof Error ? e.message : e); }
  results.push({ ok, name, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name} (${Date.now() - start} ms): ${detail}`);
}
export const must = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };

const key = JSON.parse(readFileSync("dist/manifest.json", "utf8")).key as string;
export const expectedId = [...createHash("sha256").update(Buffer.from(key, "base64")).digest("hex").slice(0, 32)]
  .map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");

export const dist = resolve(process.env.DIST ?? "dist");
export const shots = process.env.SHOTS;

export async function start() {
  const brave = await startBrave(!process.env.HEADED);
  const { id } = await brave.send("Extensions.loadUnpacked", { path: dist });
  return { brave, id: id as string };
}
