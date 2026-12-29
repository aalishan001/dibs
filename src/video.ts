export type Video = { id: string; title: string; channel: string; description: string; published: string; addressId: string };

// Runs inside the YouTube page, so it can't use anything outside itself.
export function readPlayer(): Video | null {
  const player = document.getElementById("movie_player") as any;
  const answer = player?.getPlayerResponse?.();
  const details = answer?.videoDetails;
  if (!details?.videoId) return null;
  return {
    id: details.videoId,
    title: details.title,
    channel: details.author,
    description: details.shortDescription,
    published: answer.microformat?.playerMicroformatRenderer?.publishDate,
    addressId: new URL(location.href).searchParams.get("v") ?? "",
  };
}

// Whatever comes out of the page is untrusted: plain text, capped, with a real video id.
export function cleanVideo(raw: unknown): Video | null {
  if (typeof raw !== "object" || !raw) return null;
  const r = raw as Record<string, unknown>;
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  const id = text(r.id, 20);
  if (!/^[\w-]{11}$/.test(id)) return null;
  return {
    id,
    title: text(r.title, 300),
    channel: text(r.channel, 200),
    description: text(r.description, 10_000),
    published: text(r.published, 40),
    addressId: text(r.addressId, 20),
  };
}
