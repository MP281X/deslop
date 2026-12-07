import {Context} from 'effect'
import type {Option} from 'effect'

// Where this app and the apps it reaches answer, derived once by `runApp` and never read from the environment. With `--domain` the app is `<name>.<domain>` and Auth, Gateway and Scope stand beside it; without one it answers at this machine's tailnet name and port, and every caller is the developer.
export class Origins extends Context.Service<
	Origins,
	{readonly app: URL; readonly domain: Option.Option<{readonly auth: URL; readonly gateway: URL; readonly traces: URL}>}
>()('@deslop/runtime/server/origins') {}
