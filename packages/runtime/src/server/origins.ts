import {Context, Option} from 'effect'

// Where this app and the apps it reaches answer, derived once by `runApp` and never read from the environment. With `--domain` the app is `<name>.<domain>` and Gateway and Scope stand beside it; without one it answers at this machine's tailnet name and port, and every caller is the developer.
export class Origins extends Context.Service<
	Origins,
	{readonly app: URL; readonly domain: Option.Option<{readonly gateway: URL; readonly traces: URL}>}
>()('@deslop/runtime/server/origins') {}

// An app's address under its domain, with Gateway and Scope beside it.
export function originsOn(domain: string, app: string) {
	return Origins.of({
		app: new URL(`https://${app}.${domain}`),
		domain: Option.some({gateway: new URL(`https://gateway.${domain}`), traces: new URL(`https://scope.${domain}`)})
	})
}
