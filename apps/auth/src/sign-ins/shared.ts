import {Array, Option, Result, String, pipe} from 'effect'

import {Url} from 'effect/http'

export function parentDomain(canonical: string) {
	return pipe(new URL(canonical).hostname, String.split('.'), Array.drop(1), Array.join('.'))
}

// The parsed URL, not the string that was checked: parsing drops characters, such as a newline, that no Location header may carry.
export function returnTarget(next: string, canonical: string, local: boolean) {
	return pipe(
		Result.getSuccess(Url.fromString(next)),
		Option.filter(target => {
			if (target.username !== '' || target.password !== '') return false
			if (local) return target.origin === new URL(canonical).origin
			if (target.protocol !== 'https:') return false
			const domain = parentDomain(canonical)
			return target.hostname === domain || String.endsWith(target.hostname, `.${domain}`)
		}),
		Option.map(target => target.href)
	)
}
