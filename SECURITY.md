# Security

## Reporting a problem

Please use "Report a vulnerability" on this repository's Security tab, not a public issue.

## What could go wrong, and what Dibs does about it

| Risk | What Dibs does |
|---|---|
| It damages your calendar | Every day it uses a permission that covers only calendars it made itself. The import needs more, so it shows a preview, saves a backup before the first change, checks afterwards that everything else is the same, and can be undone |
| A video's title or description contains something nasty | It is treated as plain text and cut to a fixed length. No page uses `innerHTML` or anything like it. A test checks this |
| A long, hostile description freezes the browser | The date and title patterns are tested against long hostile text |
| A web page presses the button for you | Only real mouse and keyboard clicks count |
| A stolen token | It works for an hour, covers only the Dibs calendar, stays in memory and is never logged. "Disconnect" cancels it at Google |
| It talks to somewhere else | The manifest has a rule that lets the browser connect to Google and TMDB only |
| A bad dependency | None are shipped. The build tools have fixed versions, and their install scripts are off |
| A tampered release | GitHub builds it from a tag and adds a checksum and a build attestation. The build steps are pinned to exact commits |

## A trade-off you should know about

Google advises against the sign-in method used here (the "implicit" flow), because a token travels in a web address. Dibs still uses it: the address belongs to the extension itself, the token lasts an hour, and the alternative stores a long-lived key in your browser.

Your TMDB key and list are stored by the browser without extra encryption, so anyone who can use your computer account can read them.

## Checking a release

With the GitHub CLI: `gh attestation verify dibs-v1.0.0.zip --repo aalishan001/dibs`
