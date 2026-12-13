import {Array, Option, Result, Schema, String, Struct, pipe} from 'effect'

import {Url} from 'effect/http'

// Whether a return address must share the canonical origin (a local run) or sit under its parent domain.
export type ReturnOrigin = typeof ReturnOrigin.Type
export const ReturnOrigin = Schema.Literals(['local', 'public'])

export function parentDomain(canonical: string) {
	return pipe(new URL(canonical).hostname, String.split('.'), Array.drop(1), Array.join('.'))
}

// The parsed URL, not the string that was checked: parsing drops characters, such as a newline, that no Location header may carry.
export function returnTarget(next: string, canonical: string, mode: ReturnOrigin) {
	return pipe(
		Result.getSuccess(Url.fromString(next)),
		Option.filter(target => {
			if (!String.isEmpty(target.username) || !String.isEmpty(target.password)) return false
			if (mode === 'local') return target.origin === new URL(canonical).origin
			if (target.protocol !== 'https:') return false
			const domain = parentDomain(canonical)
			return target.hostname === domain || String.endsWith(target.hostname, `.${domain}`)
		}),
		Option.map(Struct.get('href'))
	)
}
