# Deploy intent

- Show only the local Linux machine. Hide process IDs, nameless listeners and routine services. Never read process environments.
- Offer public access only for apps with Auth at their own name. Otherwise use the tailnet.
- Limit Restart and Logs to owned user app services. No Stop or job runner.
- Mark recorded starts, not Restart taps. Distinguish an empty history from a pending read.
