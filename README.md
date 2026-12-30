# Dibs

One click on a trailer puts the Indian release date in your Google Calendar.

Dibs is a small extension for Brave and Chrome. It adds a button under YouTube videos. Click it on a trailer, and the film or series goes into a calendar called "Dibs" inside your Google Calendar.

**Not released yet.** It works, and the first release is being prepared.

![One click on a trailer, then the list](docs/click.gif)

Recorded with a made-up film, page and accounts.

## What it does

- Reads the date from the video's title and description, and checks it against TMDB, a free film database. The Indian date wins over the American one.
- For a film in theatres, adds a second event for the likely streaming date, marked "expected".
- For a series, one event on the season's first day.
- If only the month is known, uses the 1st and says the date isn't final.
- If there is no date yet, puts the title on a waiting list. "Sync now" looks for new and changed dates and fixes the calendar.
- If it isn't sure which film or date it is, it says so and leaves the calendar alone.
- Undo for 8 seconds after each click. Clicking twice never makes two events.
- Can find the films already in your main calendar and add them to the list. You choose which, and you can undo it.

Shortcuts: Alt+T does the same as the button, Alt+L opens your list. You can also type `dibs` and a space in the address bar.

## What it can't do

- Work on a phone, in Firefox, or on trailers outside YouTube.
- Sync by itself. You press "Sync now".
- Keep your list in the cloud. It lives in this browser, so save a backup now and then.
- Always be right. On 34 videos it had never seen (22 trailers, and 12 that only looked like one), it got 33 right in December 2026. The expected streaming date is a guess: 8 weeks after theatres, or 4 for Tamil, Telugu, Malayalam and Kannada films. TMDB is kept up by volunteers, and small films are often missing.

## What it can access, and why

| Permission | Why |
|---|---|
| `identity` | Opens Google's own sign-in window |
| `storage` | Keeps your settings and list in this browser |
| `contextMenus` | The menu when you right-click the icon |
| `activeTab`, `scripting` | Makes the icon work in tabs that were open before Dibs was installed |
| Scripts on `www.youtube.com` | Shows the button, and reads the open video when you click it |
| `api.themoviedb.org` | Speed only. Without it, the browser asks TMDB for permission before every request, and a click takes longer. The browser may describe it as "Read and change your data on api.themoviedb.org". Dibs only looks up films and series there |
| Google: `calendar.app.created` | Makes the Dibs calendar. It can't see or change your other calendars |
| Google: `calendar.events.owned` | Only if you import, or move an imported event. Asked for at that moment and not stored |

There is no server and no tracking. More in [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md).

## Install

1. Download the zip from [Releases](https://github.com/aalishan001/dibs/releases) and unzip it into a folder you will keep. Until the first release is there, build it yourself with Node 24 or later: `npm ci`, then `npm run build -- --release`. That makes a `dist` folder.
2. Open `brave://extensions` or `chrome://extensions`, turn on Developer mode, choose "Load unpacked" and pick that folder. The settings page opens.

Leave Developer mode on. Without it the browser switches off extensions loaded from a folder. To update, replace the files in the same folder and press the reload arrow on Dibs, or open your list and press "Reload Dibs". Until then the browser keeps running the old version. Your list stays.

Then connect your own accounts. Both are free and need no card.

3. **Google.** Make a project in the Google Cloud console in ["Personal mode"](https://support.google.com/cloud/answer/15544987). Choose "Web application" and add the redirect address shown in Dibs' settings. Turn on the Google Calendar API in that project. Copy the client id into the settings. Dibs doesn't need the client secret.
4. **TMDB.** Make an account at [themoviedb.org](https://www.themoviedb.org), ask for an API key for personal use, and copy the "API Read Access Token" into the settings.
5. Press "Connect Google Calendar".

## For developers

No framework, and nothing from npm is shipped. `npm test` runs the quick tests. `npm run test:brave` clicks through a real Brave with an empty profile and made-up accounts. `npm run build` fails if the extension grows past 100 KB zipped, or past 5 KB on YouTube.

## Credits

This product uses the TMDB API but is not endorsed or certified by TMDB. Streaming platforms come from JustWatch, through TMDB.

MIT licence.
