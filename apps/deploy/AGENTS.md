# Deploy intent

- **One machine.** Show only the Linux machine Deploy runs on: no machine switcher, no link to another machine's Deploy, no macOS inventory.
- **Expose.** Ask only who can reach the port: Tailnet or Public.
- **Processes.** Hide process IDs, nameless listeners and routine system services. Leave process environments unread.
- **Controls.** Restart, Logs and Stop act only on owned user app services.
- **History.** Open at 24h and keep the chosen range in the URL for machine and app metric history. Process and restart history stay at one rolling hour. Draw restart lines at recorded starts, not when Restart is pressed. Show an authorised empty history as empty, not loading.
