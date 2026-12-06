# Deploy intent

- **One machine.** Show only the Linux machine Deploy runs on: no machine switcher, no link to another machine's Deploy, no macOS inventory.
- **Expose.** Ask only who can reach the port: Tailnet, or Public for an app with Auth, at its own name on the Auth domain.
- **Processes.** Hide process IDs, nameless listeners and routine system services. Leave process environments unread.
- **Controls.** Restart (in a service's detail only) and Logs act only on owned user app services. Deploy neither stops services nor runs jobs.
- **History.** Open at 24h and keep the chosen range in the URL for machine and app metric history. Process and restart history stay at one rolling hour. Draw restart lines at recorded starts, not when Restart is pressed. Show an authorised empty history as empty, not loading.
