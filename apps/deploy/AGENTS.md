# Deploy intent

- Show only the local Linux machine. Hide process IDs, nameless listeners and routine services. Never read process environments.
- The web and iPhone apps only read: no Expose, Restart, Logs, Stop or job runner. Exposures change only through MCP.
- Offer public access only for apps that run with a domain, at their own name. Otherwise use the tailnet.
- Mark recorded starts. Distinguish an empty history from a pending read.
