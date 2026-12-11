# Scope intent

- **Operations.** Show one list for the chosen app. Use the root span name. Show failures first, then the most recently seen operations. Keep quiet apps selectable even when their list is empty in the chosen time frame.
- **Traces.** A failed row names its failing span under its title. Select it to open the diagnostic, which does not repeat the row message. Show new arrivals as they come in. Link directly to an operation, trace or span.
- **CI.** Agents read CI with the gh and glab CLIs and T3's CI-log tool.
- **Phone.** Tab moves focus; selection does not.
