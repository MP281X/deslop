import {Array, Option, Result, String, Struct, pipe} from 'effect'

import {Url} from 'effect/http'

export function parentDomain(canonical: string) {
	return pipe(new URL(canonical).hostname, String.split('.'), Array.drop(1), Array.join('.'))
}

// The parsed URL, not the string that was checked: parsing drops characters, such as a newline, that no Location header may carry.
export function returnTarget(next: string, canonical: string) {
	return pipe(
		Result.getSuccess(Url.fromString(next)),
		Option.filter(target => {
			if (!String.isEmpty(target.username) || !String.isEmpty(target.password)) return false
			if (target.protocol !== 'https:') return false
			const domain = parentDomain(canonical)
			return target.hostname === domain || String.endsWith(target.hostname, `.${domain}`)
		}),
		Option.map(Struct.get('href'))
	)
}

// Where a sign-in started from `next` ends: a retry from Gateway's own page goes on to the app that first sent the browser there, and no page keeps the last attempt's error.
export function signInTarget(next: string, canonical: string) {
	return Option.flatMap(returnTarget(next, canonical), href => {
		const page = new URL(href)
		if (page.origin !== new URL(canonical).origin) return Option.some(href)
		const sent = Option.fromNullishOr(page.searchParams.get('next'))
		page.searchParams.delete('error')
		page.searchParams.delete('next')
		return Option.match(sent, {onNone: () => Option.some(page.href), onSome: found => returnTarget(found, canonical)})
	})
}
