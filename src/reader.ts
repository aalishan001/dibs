// Runs in YouTube's own context, because only there can the player be asked
// what is playing. It does nothing until the Dibs button asks.
import { readPlayer } from "./video.ts";

document.addEventListener("dibs-ask", () => {
  let detail = "null";
  try {
    detail = JSON.stringify(readPlayer());
  } catch { /* the button reports that nothing came back */ }
  document.dispatchEvent(new CustomEvent("dibs-answer", { detail }));
});
