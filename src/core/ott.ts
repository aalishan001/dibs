import gaps from "../data/ott-gaps.json" with { type: "json" };
import { addDays } from "./dates.ts";

// When a film usually reaches streaming after theatres. A guess, always shown as one.
export function expectedOtt(theatreDay: string, language?: string): string {
  return addDays(theatreDay, (gaps as Record<string, number>)[language ?? ""] ?? gaps.other);
}
