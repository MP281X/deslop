# Scope

Send OTLP/HTTP JSON to `/v1/traces` and `/v1/logs`: uncompressed `application/json`, at most 1 MiB per export. A service name shaped like `owner/repo` is reserved for the GitHub webhook below, so its records are rejected.

For GitHub Actions, a repository webhook to `/v1/github` with JSON content and the _Workflow runs_ and _Workflow jobs_ events; its secret is `GITHUB_WEBHOOK_SECRET` in `~/.deslop/scope.env`, beside a `GITHUB_TOKEN` with Actions read access for job logs.

On the Mac, run `vp run iphone:prepare` and install the generated project's CocoaPods dependencies. Build its Release scheme in Xcode. The default server is `https://scope.mp281x.xyz`; set `EXPO_PUBLIC_APP_URL` to use a different HTTPS origin. Use the same generated project and origin for `vp run build:iphone` so the update matches the installed app's native fingerprint.

Use `check_ingestion` with the app name to find the newest sender on each side, its reported release and run, and the last retained event. Rejections are global: Scope records the route and whether credentials were supplied, not an app name claimed by a refused caller. Auth identifies senders; anonymous exports cannot overwrite a span or log it has already identified. Scope does not export its own telemetry.

`read_trace` returns the trace and each span's `{traceId, spanId}` locator. Pass that pair for a span's attributes or logs; when reading logs, continue with `logCursor` from `nextLogCursor`. In Scope, Copy trace link in the detail menu opens the same retained trace independently of its operation list.

A pending GitHub job-log fetch resumes after Scope restarts. If logs are missing, check the webhook delivery and the Actions read permission first. A failed job keeps its whole log; successful jobs retain warnings, errors and the last ten lines of each workflow step.
