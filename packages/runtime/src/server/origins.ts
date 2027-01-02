import {Context, Option, String} from 'effect'

import {parentDomain} from '#shared/auth.ts'

// Where this app and the apps it reaches answer, derived once by `runApp` and never read from the environment. With `--domain` the app is `<name>.<domain>` (or its own `config.hostname`) and Gateway and Scope stand beside it; without one it answers at this machine's tailnet name and port, and every caller is the developer.
export class Origins extends Context.Service<
	Origins,
	{
		readonly app: URL
		readonly domain: Option.Option<{
			readonly deploy: URL
			readonly gateway: URL
			readonly name: string
			readonly traces: URL
		}>
	}
>()('@deslop/runtime/server/origins') {}

// An app's address under its domain, or at a domain of its own, with Deploy, Gateway and Scope beside it.
export function originsOn(domain: string, app: string, hostname: Option.Option<string> = Option.none()) {
	return Origins.of({
		app: new URL(`https://${Option.getOrElse(hostname, () => `${app}.${domain}`)}`),
		domain: Option.some({
			deploy: new URL(`https://deploy.${domain}`),
			gateway: new URL(`https://gateway.${domain}`),
			name: app,
			traces: new URL(`https://scope.${domain}`)
		})
	})
}

// The domain shared by this app and Gateway for cookies; none on a local install or when the app lives on a domain of its own.
export function cookieDomain(origins: Origins['Service']) {
	return Option.flatMap(origins.domain, domain => {
		const parent = parentDomain(domain.gateway.origin)
		return Option.liftPredicate(
			parent,
			() => origins.app.hostname === parent || String.endsWith(origins.app.hostname, `.${parent}`)
		)
	})
}
