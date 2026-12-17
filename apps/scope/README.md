# Scope

Send OTLP/HTTP JSON to `/v1/traces` and `/v1/logs`: uncompressed `application/json`, at most 1 MiB per export.

Rejections are global: Scope records the route and whether credentials were supplied, not an app name claimed by a refused caller. Gateway identifies senders; anonymous exports cannot overwrite a span or log it has already identified. Scope does not export its own telemetry.
