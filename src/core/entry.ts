export type ReleaseDate = {
  day: string; // "2027-01-08"
  precision: "day" | "month";
  status: "confirmed" | "india-unconfirmed" | "expected";
  source: "tmdb-in" | "tmdb-other" | "description" | "estimate" | "manual" | "calendar";
  checkedAt: string;
  said?: string; // for a date read from a video: the day that video came out
};
export type Slot = "theatre" | "ott" | "premiere";
export type Where = "theatre" | "streaming" | "both" | "unknown";
export type EventRecord = {
  calendarId: string;
  eventId: string;
  lastWritten: string; // what we wrote last, to notice changes made by the user
  link?: string; // opens it in Google Calendar
  kept?: true; // the user changed this event and chose to keep their version
};
export type Entry = {
  id: string; // "movie:12345", "tv:678:s3", or "yt:<videoId>" when not matched
  kind: "movie" | "series";
  title: string;
  season?: number;
  language?: string;
  genres: string[];
  minutes?: number;
  where: Where;
  platforms: string[];
  dates: Partial<Record<Slot, ReleaseDate>>;
  hint?: string; // "Pongal 2027"
  state: "waiting" | "dated" | "look" | "out" | "watched" | "dropped";
  events: Partial<Record<Slot, EventRecord>>;
  videos: string[]; // YouTube ids
  tickets?: string[]; // ids of the ticket events in the user's own calendar. Dibs never changes those
  origin: "click" | "import" | "manual";
  tmdbAt?: string; // when TMDB's details were last fetched: they may be kept for 6 months
  asks?: string; // something only the user can decide, such as an event they moved themselves
  history: { at: string; what: string }[];
};

// What TMDB knows about one film or series, in our own words.
export type Work = {
  kind: "movie" | "series";
  tmdbId: number;
  title: string;
  original: string;
  language: string;
  indian: boolean;
  genres: string[];
  minutes?: number;
  world?: string;
  india: { theatre?: string; digital?: string };
  us: { theatre?: string; digital?: string };
  platforms: string[];
  trailers: string[];
  seasons: { n: number; day?: string }[];
};
export type Candidate = Pick<Work, "kind" | "tmdbId" | "title" | "original" | "language"> & { day?: string };
export type Video = { id: string; title: string; channel: string; description: string; published: string };
