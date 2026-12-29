import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const src = new URL("../src/", import.meta.url);

test("text never becomes HTML or code", () => {
  for (const name of readdirSync(src, { recursive: true }) as string[]) {
    if (!name.endsWith(".ts")) continue;
    const code = readFileSync(new URL(name.replaceAll("\\", "/"), src), "utf8");
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/, name);
  }
});

test("the manifest asks for exactly the agreed permissions", () => {
  const m = JSON.parse(readFileSync(new URL("manifest.json", src), "utf8"));
  assert.deepEqual(m.permissions.toSorted(), ["activeTab", "contextMenus", "identity", "scripting", "storage"]);
  assert.equal(m.host_permissions, undefined);
  assert.deepEqual([...new Set(m.content_scripts.flatMap((c: any) => c.matches))], ["https://www.youtube.com/*"]);
});

test("every icon in the manifest is a PNG of the size it claims", () => {
  const m = JSON.parse(readFileSync(new URL("manifest.json", src), "utf8"));
  for (const [size, file] of Object.entries({ ...m.icons, ...m.action.default_icon })) {
    const png = readFileSync(new URL(`icons/${file}`, src));
    assert.equal(png.toString("latin1", 1, 4), "PNG", String(file));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [Number(size), Number(size)], String(file));
  }
});
