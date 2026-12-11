# OPM intent

- **Discovery.** Find chapters automatically; a pasted link is never a source. Prioritise the English manga over the webcomic. Find chapters the day they are posted. Follow communities, not a single translator.
- **Home.** The series, the one with a new chapter (unread and newer than the newest one opened) first and in the app's colour with how many; no chart. The chosen series' chapters sit beside it, newest first, each with its cover, release date and a progress ring.
- **Chapters.** Open each chapter at its saved page. A chapter fills the screen. Keep a reader's place when chapters are found. A page that fails to download asks again by itself.
- **Reader.** Pages turn right to left one at a time. Folded or upright, each page fits whole, never cropped or zoomed; unfolded like a book, two-page spreads fit together at a shared scale, flush at the spine, the Dynamic Island over a page's corner; keep each spread within one chapter. The saved place is a page, and folding, unfolding or turning keeps it. Add the next chapter when the reader reaches it. The reader fills the screen with no bars; Back is in the sidebar and the edge swipe goes back. A chapter's end flows into the next.
- **Notifications.** The Live Activity is the chapter announcement; send no second alert. Announce new chapters once per device, with no backlog when a phone registers.

Local settings go in this app’s untracked `.env`:

```dotenv
APNS_KEY=
# EXPO_PUBLIC_OPM_DEVELOPMENT=1
```
