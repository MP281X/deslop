# Scope

Send OTLP/HTTP JSON as Effect's exporter writes it to `/v1/traces` and `/v1/logs`: uncompressed `application/json`, at most 1 MiB per export. A record spelled another way is dropped alone.

Gateway identifies senders; anonymous exports cannot overwrite a span it has already identified.
