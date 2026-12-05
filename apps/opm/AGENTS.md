# OPM intent

- **Discovery.** Find chapters automatically; a pasted link is never a source. Prioritise the English manga over the webcomic. Find chapters the day they are posted. Follow communities, not a single translator.
- **Home.** Covers only, newest first: each with its number, a dot while the chapter is new (unread and newer than the newest one opened) and a line along its foot for how far in you are. The Duo rail's ring shows how far into the open chapter you are and its glyph slider, a book and a globe, switches the series; on the web the hard header's logo, like the rail's icon, opens every chapter.
- **Chapters.** Open each chapter at its saved page. The web and open Duo show one chapter index beside the page, with search below the list. Keep a reader's place when chapters are found.
- **Reader.** Pages turn right to left one at a time. Folded or upright, each page fits whole, never cropped or zoomed; unfolded like a book, two-page spreads fit together at a shared scale, flush at the spine, the Dynamic Island over a page's corner; keep each spread within one chapter. The saved place is a page, and folding, unfolding or turning keeps it. Add the next chapter when the reader reaches it. A tap shows the system bars.
- **Notifications.** The Live Activity is the chapter announcement; send no second alert. Announce new chapters once per device, with no backlog when a phone registers.

Local settings go in this app’s untracked `.env`:

```dotenv
APNS_KEY=
EXPO_PUBLIC_APP_URL=https://opm.mp281x.xyz
EXPO_PUBLIC_AUTH_URL=https://auth.mp281x.xyz
# EXPO_PUBLIC_OPM_DEVELOPMENT=1
```
