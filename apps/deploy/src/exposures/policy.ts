import {Array, Function, Option, Schema, String, pipe} from 'effect'

import {RuntimeConfig} from '@deslop/runtime/shared/schema'

import {Exposure} from './contract.ts'

import {PortOwner} from '#inventory/contract.ts'
import {CADDY_ADMIN_PORT} from '#proxies/server.ts'

// Why a port is never published whatever listens on it, known without connecting to it; none for any other port.
export function reservedPort(port: number) {
	return pipe(
		port,
		Option.liftPredicate(candidate => candidate === CADDY_ADMIN_PORT),
		Option.map(Function.constant('Caddy’s admin port is never published'))
	)
}

// Only a fresh, unambiguous owner and a definitive local HTTP probe are publication evidence.
export type Listener = typeof Listener.Type
export const Listener = Schema.TaggedUnion({
	Absent: PortOwner.cases.Absent.fields,
	Found: {...PortOwner.cases.Found.fields, runtime: Schema.Option(RuntimeConfig)},
	Unavailable: PortOwner.cases.Unavailable.fields
})

// Where a public app is served: its own name on the domain its Gateway answers on; none for an app without a domain.
export function publicHost(runtime: RuntimeConfig) {
	return pipe(
		runtime.gateway,
		Option.flatMap(String.match(/^https:\/\/gateway\.(?<domain>[^/]+)\/?$/u)),
		Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['domain'])),
		Option.map(domain => `${runtime.name}.${domain}`)
	)
}

// The saved hostname pattern admits any label length, while DNS carries at most 63 characters per label.
export function publishable(fields: Parameters<typeof Exposure.makeOption>[0]) {
	return Option.filter(Exposure.makeOption(fields), exposure =>
		pipe(
			exposure.hostname,
			String.split('.'),
			Array.every(label => label.length <= 63)
		)
	)
}

// Why `exposure` may not be published over what now listens on its port; none when it may.
export function refusal(exposure: Exposure, listener: typeof Listener.cases.Found.Type) {
	const reserved = reservedPort(exposure.port)
	if (Option.isSome(reserved)) return reserved
	// A managed unit and its runtime must name the same app; the runtime alone can name a preview.
	const owner = pipe(
		listener.owner,
		String.match(/^user:deslop-(?<unit>[a-z0-9-]+?)(?:\.service)?$/u),
		Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['unit']))
	)
	if (Option.exists(listener.runtime, runtime => Option.exists(owner, unit => runtime.name !== unit))) {
		return Option.some(`The runtime on port ${exposure.port} does not match its service`)
	}
	return pipe(
		listener.runtime,
		Option.flatMap(runtime => Option.map(publicHost(runtime), hostname => ({hostname, name: runtime.name}))),
		Option.match({
			onNone: () => Option.some('Only an app that runs with a domain can be public, at its own name on that domain'),
			onSome: own => {
				if (exposure.name !== own.name) {
					return Option.some(`Port ${exposure.port} belongs to ${own.name}; publish it only under the name ${own.name}`)
				}
				if (exposure.hostname !== own.hostname) return Option.some(`Publish ${own.name} only at ${own.hostname}`)
				return Option.none()
			}
		})
	)
}

// Why `exposure` may not be saved beside the owned ones: its name is taken, or an owned exposure holds its hostname; none when it may.
export function ownedConflict(owned: readonly Exposure[], exposure: Exposure) {
	if (Array.some(owned, row => row.name === exposure.name)) {
		return Option.some('Remove the existing owned exposure, and let its removal finish, before changing it')
	}
	if (Array.some(owned, row => row.hostname === exposure.hostname)) {
		return Option.some('This hostname already has an owned exposure')
	}
	return Option.none()
}

// A fresh owner mismatch is definitive even when the new listener's HTTP probe cannot answer.
export function restoreRefusal(row: Exposure, listener: PortOwner) {
	if (PortOwner.isAnyOf(['Unavailable'])(listener)) return Option.some(listener.reason)
	if (PortOwner.isAnyOf(['Absent'])(listener)) {
		return Option.some(`Nothing listens on 127.0.0.1:${row.port}, so it is not published until its owner does`)
	}
	if (row.owner === listener.owner) return Option.none()
	// A bare executable's ownership stamp is private, not a process label.
	if (String.startsWith(row.owner, 'process:') || String.startsWith(listener.owner, 'process:')) {
		return Option.some(
			`Port ${row.port} now has a different listener, so Deploy withdraws this site; it returns when its saved owner listens again`
		)
	}
	return Option.some(
		`Port ${row.port} now belongs to ${listener.owner}, not ${row.owner}, so Deploy withdraws this site; it returns when ${row.owner} listens again`
	)
}

export function exposureUrl(row: Exposure) {
	return `https://${row.hostname}`
}
