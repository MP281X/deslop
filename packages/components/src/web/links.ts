import {Array, Option, Order, Schema, String, pipe} from 'effect'

import {APP_NAMES, APP_PORTS} from '#src/shared/apps.gen.ts'

export type AppId = typeof AppId.Type
export const AppId = Schema.Literals(APP_NAMES)

// Another app's page, such as Scope's for one app: on its subdomain in place of this app's, or on a host without a domain, at its port.
export function appHref(app: AppId, path = '/') {
	const labels = String.split(location.host, '.')
	return pipe(
		Array.head(labels),
		Option.filter(label => labels.length > 1 && Array.contains(APP_NAMES, label)),
		Option.match({
			onNone: () => `${location.protocol}//${location.hostname}:${APP_PORTS[app]}`,
			onSome: () => `${location.protocol}//${Array.join([app, ...Array.drop(labels, 1)], '.')}`
		}),
		String.concat(path)
	)
}

// An address as the page keeps it: its path and its search in any order.
export function addressKey(url: URL) {
	return `${url.pathname}?${pipe([...url.searchParams], Array.map(String.String), Array.sort(Order.String), Array.join('&'))}`
}
