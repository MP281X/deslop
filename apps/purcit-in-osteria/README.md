# El Purcît in Ostarie

Run `vp run preview` here after installing the workspace. The public festival page opens on port 5110. Run `vp run build` for the packaged server and the iPhone bundle.

Effect UI renders the Italian document during the web build. Serve it with the app server, since the painting comes from `GET /festa.webp`. Each request samples one of the four supplied paintings with replacement. The image response is never cached. The three local typefaces ship with their licenses.

Web, iPhone and the interactive MCP tool `show_festival` read the same festival details. Keep unconfirmed dates, venues, dishes and booking information out of that model.
