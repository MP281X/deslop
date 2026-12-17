# Gateway

Gateway shows your browser sessions and masked AI keys. Admins can approve GitHub sign-ins and manage people. Auth remains the identity service and owns the GitHub callback.

For local development, start Auth and pass its listening port to Gateway with `--auth-port` or `AUTH_PORT`. Hosted Gateway uses the Auth origin from `--domain`.

Gateway’s MCP server lists your AI keys and removes one. Agents reach other MCP servers through T3, not Gateway.
