# Portfolio

The CV is public, and printing either page prints it on one sheet. Review the printed page as well as the browser view before publishing changes. The server draws both pages as it starts, so they read and print before or without the script, which takes them over in place.

The trails beside the profile show when Deploy, OPM, Scope, Stash and Trips last changed on GitHub: the server reads one commit per app without an account every 15 minutes, keeps the last good read, and sends only the app's name and the time.

The public room shows GitHub handles verified by Gateway; other visitors get an anonymous alias kept across reloads and tabs by a host-only cookie (blocking cookies gives a new alias per connection, and the cookie grants no account access). Aliases reset when the server restarts.

Visitor alerts go to the Gateway admin (`GITHUB_ADMINS`) on a tailnet-connected iPhone after granting notification permission. An active visitor who stays 20 seconds or prints triggers one quiet notice, updated while they read and replaced by a summary on exit (audible only if printed); more than three visits in an hour fold into an hourly digest, and the owner's own visits stay silent. Reports include only referring site, phone vs. computer, seconds per section and print status — held in memory for 10 minutes after exit, saving only device registrations.
