// Draws the PNG icons from icon.svg, using Brave so no image library is needed.
// Run it only when the drawing changes: node scripts/icons.ts
import { readFileSync, writeFileSync } from "node:fs";
import { startBrave } from "../test/browser/brave.ts";

const svg = readFileSync("src/icons/icon.svg", "utf8");
const brave = await startBrave(true);
try {
  const page = await brave.open("about:blank");
  for (const size of [16, 32, 48, 128]) {
    const png: string = await page.run(`(async () => {
      const image = new Image(${size}, ${size});
      image.src = "data:image/svg+xml," + encodeURIComponent(${JSON.stringify(svg)});
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = ${size};
      canvas.getContext("2d").drawImage(image, 0, 0, ${size}, ${size});
      return canvas.toDataURL("image/png").split(",")[1];
    })()`);
    writeFileSync(`src/icons/${size}.png`, Buffer.from(png, "base64"));
  }
} finally {
  await brave.stop();
}
