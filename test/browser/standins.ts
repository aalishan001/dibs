// Runs inside the extension's background script during tests. It answers for
// Google and TMDB, so no account is needed and nothing real is written.
// Every film exists, and is out in India on 7 May 2027.
export function standIns() {
  const g = globalThis as any;
  const events = new Map<string, any>();
  const state = (g.standIn = { events, calls: [] as string[], calendars: 0, down: false, apiOff: false, films: new Map<number, string>() });
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const idOf = (name: string) => [...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 900_000, 7) + 1000;
  chrome.identity.launchWebAuthFlow = (async ({ url }: { url: string }) => {
    const q = new URL(url).searchParams;
    return `${q.get("redirect_uri")}#access_token=made-up&expires_in=3599&scope=${encodeURIComponent(q.get("scope")!)}&state=${q.get("state")}`;
  }) as any;
  g.fetch = async (input: string, init: any = {}) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    state.calls.push(`${method} ${url.host}${url.pathname}`);
    if (state.down) throw new TypeError("Failed to fetch");
    if (url.host === "api.themoviedb.org") {
      if (url.pathname.startsWith("/3/search/")) {
        const name = url.searchParams.get("query")!;
        const id = idOf(name.toLowerCase());
        state.films.set(id, name);
        return json(200, { results: [{ id, media_type: "movie", title: name, original_title: name, original_language: "hi", release_date: "2027-05-07" }] });
      }
      const id = Number(url.pathname.split("/").at(-1));
      const title = state.films.get(id) ?? "Made Up";
      return json(200, { id, title, original_title: title, original_language: "hi", origin_country: ["IN"], release_date: "2027-05-07", genres: [{ name: "Drama" }], runtime: 120, release_dates: { results: [{ iso_3166_1: "IN", release_dates: [{ type: 3, release_date: "2027-05-07T00:00:00.000Z" }] }] }, videos: { results: [] } });
    }
    const body = init.body ? JSON.parse(init.body) : undefined;
    const [, , , , calendar, , id] = url.pathname.split("/").map(decodeURIComponent);
    if (!calendar) return json(200, { id: `made-up-calendar-${++state.calendars}` });
    if (state.apiOff) return json(403, { error: { errors: [{ reason: "accessNotConfigured" }] } });
    if (!url.pathname.includes("/events")) return calendar!.startsWith("made-up") ? json(200, { id: calendar }) : json(404, { error: { errors: [{ reason: "notFound" }] } });
    if (!id && method === "GET") return json(200, { items: [...events.values()].filter((e) => e.status !== "cancelled") });
    if (method === "POST") {
      if (events.has(body.id)) return json(409, { error: { errors: [{ reason: "duplicate" }] } });
      events.set(body.id, { ...body, htmlLink: `https://www.google.com/calendar/event?eid=${body.id}` });
      return json(200, events.get(body.id));
    }
    const event = events.get(id!);
    if (!event) return json(404, { error: { errors: [{ reason: "notFound" }] } });
    if (method === "DELETE") { event.status = "cancelled"; return new Response(null, { status: 204 }); }
    if (method === "PUT" || method === "PATCH") Object.assign(event, body);
    return json(200, event);
  };
}
