# El Purcît in Ostarie

Public Italian page for Martignacco's winter festival. Install: `npm install --global @deslop/purcit-in-ostarie`.

A new year changes the dates, edition, `PROGRAMME` and `MENU` in `src/festival/view.ts` and the description in `src/web/document.ts`. Adding a photo is two AVIF sizes in `src/festival/photos/` (`-sm` and `-lg`; 360×360 and 800×800 squares for `DISHES`) and one entry in `src/festival/view.ts`.

`src/festival/festa.avif` adapts a CC BY-SA 4.0 photo: keep author, source, licence and modified note in the file's XMP metadata and in `src/web/document.ts`'s `<head>`, not visible on the page. `wordmark.webp` is the festival's own lettering in black, without its background; `mascot.webp` is its man and pig, cut from the same logo.

`src/festival/icons.avif` holds the page's thirteen drawings, three across and five down on a clear background: twelve events and dishes, and the map.
