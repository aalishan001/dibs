const API = "https://api.themoviedb.org/3";

export type Film = {
  id: number;
  title: string;
  language: string;
  india: { day: string; type: number }[]; // type 3 is theatres, 4 is digital
  platforms: string[]; // from JustWatch, through TMDB
  trailers: string[]; // YouTube ids
};

async function get(key: string, path: string, query: Record<string, string>): Promise<any> {
  const res = await fetch(`${API}${path}?${new URLSearchParams(query)}`, {
    headers: { Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`TMDB answered ${res.status}`);
  return res.json();
}

export async function findFilm(key: string, name: string): Promise<Film | undefined> {
  const hit = (await get(key, "/search/movie", { query: name, region: "IN" })).results?.[0];
  if (!hit) return undefined;
  return readFilm(await get(key, `/movie/${Number(hit.id)}`, { append_to_response: "release_dates,videos,watch/providers" }));
}

export function readFilm(m: any): Film {
  const text = (v: unknown) => String(v ?? "").slice(0, 200);
  const india = m.release_dates?.results?.find((r: any) => r.iso_3166_1 === "IN")?.release_dates ?? [];
  return {
    id: Number(m.id),
    title: text(m.title),
    language: text(m.original_language),
    // TMDB writes a day as midnight UTC. Keep the day, drop the rest.
    india: india.map((r: any) => ({ day: text(r.release_date).slice(0, 10), type: Number(r.type) })),
    platforms: (m["watch/providers"]?.results?.IN?.flatrate ?? []).map((p: any) => text(p.provider_name)),
    trailers: (m.videos?.results ?? []).filter((v: any) => v.site === "YouTube").map((v: any) => text(v.key)),
  };
}
