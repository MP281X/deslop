# Portfolio intent

- **Profile.** Show a public profile and printable CV with no sign-in and no persisted visitor data.
- **Presence.** Show live visitor cursors, trails and two wandering bots. A tab keeps its guest identity through reloads. Tabs with the same identity share one cursor and colour until the last tab closes. When presence is unavailable, say so and keep the profile and CV in place.
- **iPhone.** Read the public profile without signing in, in the shared list-and-detail template; Print opens the web CV. Both platforms use the screen data in `src/profile/screen.ts` and `src/cv/screen.ts`; live pointer presence stays on the web. Keep the web Tailwind stylesheet for Portfolio’s own design.
