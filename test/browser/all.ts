// Checks in a real Brave what can be checked without anyone's account.
// Run with: npm run test:brave   (add HEADED=1 to watch it)
import { results } from "./setup.ts";

const stopped = (await Promise.allSettled([import("./youtube.ts"), import("./pages.ts")])).filter((r) => r.status === "rejected");
for (const s of stopped) console.log(`FAIL a test stopped early: ${s.reason}`);
const failed = results.filter((r) => !r.ok).length + stopped.length;
console.log(`${results.length - results.filter((r) => !r.ok).length} of ${results.length} passed`);
process.exit(failed ? 1 : 0);
