# Portfolio

The CV is public, and printing either page prints it on one sheet. Review the printed page as well as the browser view before publishing changes. The server draws both pages as it starts, so they read and print before or without the script, which takes them over in place.

The trails beside the profile show when Deploy, OPM, Scope, Stash and Trips last changed: the build reads each app's newest commit from Git and writes only its name and time into the page. A merge that changes one of them releases Portfolio too, and an open page shows it once loaded again.

The public room never shows the owner, whom Gateway names as their page connects. Every other visitor gets an anonymous alias kept across reloads and tabs by a session cookie the page sets itself (blocking cookies gives a new alias per connection, and the cookie grants no account access). Aliases reset when the server restarts.
