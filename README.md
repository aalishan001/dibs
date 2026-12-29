# Dibs

One click on a trailer puts the Indian release date in your Google Calendar.

**Not ready to use yet.** Right now this is only a test page that checks the risky parts: signing in to Google from Brave, making a calendar with the smallest permission, reading the open YouTube video, and getting a film from TMDB. It doesn't work out release dates yet.

## What it can access, and why

| Permission | Why |
|---|---|
| `identity` | Opens Google's own sign-in window |
| `storage` | Keeps your settings and list in this browser |
| `activeTab`, `scripting` | Reads the open video when you click the toolbar icon |
| Scripts on `www.youtube.com` | Shows the button, and reads the open video when you click it |
| Google: `calendar.app.created` | Makes its own calendar, and works only with calendars it made |

There is no server and no tracking. It talks only to Google and TMDB.

## Try the test page

You need Node 24 or later, and Brave.

1. `npm ci`
2. `npm run build`
3. Open `brave://extensions`, turn on Developer mode, choose "Load unpacked" and pick the `dist` folder.
4. Click the Dibs icon on any page that isn't a YouTube video.

`npm test` runs the quick tests. `npm run test:brave` runs the checks in a real Brave with an empty profile, and needs no account.

## Credits

This product uses the TMDB API but is not endorsed or certified by TMDB. Streaming platforms come from JustWatch, through TMDB.

MIT licence.
