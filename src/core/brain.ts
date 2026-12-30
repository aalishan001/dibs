// One path from a video to a decision, so a click and every measurement do exactly the same.
import { daysBetween, indianDay, readDates } from "./dates.ts";
import { type Decision, decide } from "./decide.ts";
import type { Video } from "./entry.ts";
import { findWork, type Lookup, type Match } from "./match.ts";
import { parseTitle } from "./titles.ts";

export async function readVideo(video: Video, api: Lookup, now: number): Promise<{ decision: Decision; match: Match }> {
  const parsed = parseTitle(video.title, video.channel, video.description);
  const published = indianDay(video.published);
  const text = readDates(video.title, video.description, published);
  const said = [text.theatre, text.stream, text.plain].find((d) => d?.sure && d.precision === "day")?.day;
  const obvious = parsed.not === "song" || parsed.not === "collection";
  const match: Match = obvious ? { how: "none" } : await findWork(video.id, published, parsed, api, { ...(said ? { said } : {}), recent: daysBetween(published, indianDay(now)) <= 30 });
  return { decision: decide(video, parsed, match, now, text), match };
}
