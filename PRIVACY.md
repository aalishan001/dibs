# Privacy

Dibs has no server, no account, no analytics and no error reports. Nobody but you, Google and TMDB sees anything.

## What stays in your browser

- Your list, your settings (Google client id, TMDB key, the Dibs calendar's id) and clicks that haven't gone through yet.
- Your Google address, if Google's answer includes it. It helps a silent sign-in pick the right account.
- The Google token. It works for an hour, is kept in memory only, and is gone when the browser closes.
- After an import: a full copy of each event you picked, so that you can undo it. The import page has a button that deletes this copy.

Uninstalling Dibs deletes all of it. Your Google calendars stay.

## What is sent, and to whom

| To | What | When |
|---|---|---|
| TMDB | The film or series name read from the video's title, and your key | When you press the button, sync, or search in the list |
| TMDB and Google | Nothing about the video. Dibs opens the connections, renews your Google sign-in if it ran out, and asks Google if it may write to the Dibs calendar, so that a click is faster | When your mouse reaches the button, at most once a minute |
| TMDB | The names of the calendar events you leave ticked | During an import, after you press the button |
| Google | The events Dibs makes in its own calendar | When you click or sync |
| Google | Details added to events you ticked in your main calendar. Ticket events that Gmail made are only read | During an import, after you press Apply |

The button and the short message are drawn on YouTube's page, so YouTube's own code could read them. It can't reach your list, your keys or your calendar.

## The import

It needs a wider Google permission: first to read your main calendar, then to change the events you ticked. Dibs asks at that moment, keeps the permission only while the page is open, and never stores it. Google itself remembers that you agreed, so the last step offers to take the permission back.

## Files you save

Backups are ordinary files on your computer. The list backup holds your list and no keys. The import backup holds copies of your calendar events, so treat it as private.
