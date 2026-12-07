# OPM intent

- **Discovery.** Find chapters automatically; a pasted link is never a source. Prioritise the English manga over the webcomic. Find chapters the day they are posted. Follow communities, not a single translator.
- **Home.** The series, the one with a new chapter (unread and newer than the newest one opened) first and in the app's colour with how many; under the range, a chart of the chapters each day brought; on the web the hard header's logo opens every chapter. The chosen series' chapters sit beside it, newest first, a dot while one is new.
- **Chapters.** Open each chapter at its saved page. The web and open Duo show one chapter index beside the page; on the iPhone the page fills the screen. Keep a reader's place when chapters are found. A page that fails to download asks again by itself.
- **Reader.** Pages turn right to left one at a time. Folded or upright, each page fits whole, never cropped or zoomed; unfolded like a book, two-page spreads fit together at a shared scale, flush at the spine, the Dynamic Island over a page's corner; keep each spread within one chapter. The saved place is a page, and folding, unfolding or turning keeps it. Add the next chapter when the reader reaches it. A tap shows the system bars over the page, which keeps its size; they carry Back and where you are in the chapter. A chapter's end flows into the next.
- **Notifications.** The Live Activity is the chapter announcement; send no second alert. Announce new chapters once per device, with no backlog when a phone registers.

Local settings go in this app’s untracked `.env`:

```dotenv
APNS_KEY=
# EXPO_PUBLIC_OPM_DEVELOPMENT=1
```
