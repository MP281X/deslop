import {Array, Effect, Function, Option, Record, Schema, String, Struct, pipe} from 'effect'

import {RuntimeConfig} from '@deslop/runtime/shared/schema'

import {ExposeInput, Exposure} from './contract.ts'
import type {ReachInput} from './contract.ts'

import {ExposureName, PortOwner} from '#inventory/contract.ts'
import type {Serve} from '#proxies/contract.ts'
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

// A Deslop app is saved under its own name, any other listener under its tailnet port; only a Deslop app can be public.
export const reachExposure = Effect.fn('Policy.reachExposure')(function* (
	input: ReachInput,
	listener: Extract<Listener, {readonly _tag: 'Found'}>
) {
	const name = Option.match(listener.runtime, {onNone: () => `tailnet:${input.port}`, onSome: runtime => runtime.name})
	return ExposeInput.make({
		kind: input.kind,
		name: yield* Schema.decodeEffect(ExposeInput.fields.name)(ExposureName.make(name)),
		port: input.port
	})
})

// Why `exposure` may not be published over what now listens on its port; none when it may.
export function refusal(
	exposure: Schema.Struct.Type<typeof ExposeInput.fields> & Pick<Exposure, 'hostname'>,
	listener: typeof Listener.cases.Found.Type
) {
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
	const own = Option.flatMap(listener.runtime, publicHost)
	if (exposure.kind === 'public' && Option.isNone(own)) {
		return Option.some('Only an app that runs with a domain can be public, at its own name on that domain')
	}

	return pipe(
		listener.runtime,
		Option.map(Struct.get('name')),
		Option.orElse(() => owner),
		Option.flatMap(name =>
			Option.match(listener.runtime, {
				onNone: () => Option.some(`${name} did not say how it runs; publish it once it answers`),
				onSome: runtime =>
					Option.match(runtime.gateway, {
						// Without a domain the app treats every caller as its developer.
						onNone: () => Option.some(`${name} runs without a domain, so Deploy never publishes it`),
						onSome: () => {
							if (exposure.name !== name) {
								return Option.some(`Port ${exposure.port} belongs to ${name}; publish it only under the name ${name}`)
							}
							if (exposure.kind === 'public' && !Option.contains(own, exposure.hostname)) {
								return Option.some(`Publish ${name} only at ${Option.getOrElse(own, Function.constant(''))}`)
							}
							return Option.none()
						}
					})
			})
		)
	)
}

// Why `exposure` may not be saved beside the owned ones: its name is taken, or an owned exposure holds its hostname as a public site or on the same port; none when it may.
export function ownedConflict(owned: readonly Exposure[], exposure: Exposure) {
	if (Array.some(owned, row => row.name === exposure.name)) {
		return Option.some('Remove the existing owned exposure, and let its removal finish, before changing it')
	}
	if (
		Array.some(
			owned,
			row => row.hostname === exposure.hostname && (row.kind === 'public' || row.port === exposure.port)
		)
	) {
		return Option.some('This hostname or port already has an owned exposure')
	}
	return Option.none()
}

// A fresh owner mismatch is definitive even when the new listener's HTTP probe cannot answer.
export function restoreRefusal(row: Exposure, listener: PortOwner) {
	if (PortOwner.isAnyOf(['Unavailable'])(listener)) return Option.some(listener.reason)
	if (PortOwner.isAnyOf(['Absent'])(listener)) {
		return Option.some(`Nothing listens on 127.0.0.1:${row.port}, so it is not published until its owner does`)
	}
	return pipe(
		row.owner,
		Option.filter(saved => saved !== listener.owner),
		Option.map(saved => {
			// A bare executable's ownership stamp is private, not a process label.
			if (String.startsWith(saved, 'process:') || String.startsWith(listener.owner, 'process:')) {
				return `Port ${row.port} now has a different listener, so Deploy withdraws this site; it returns when its saved owner listens again`
			}
			return `Port ${row.port} now belongs to ${listener.owner}, not ${saved}, so Deploy withdraws this site; it returns when ${saved} listens again`
		})
	)
}

// Whether this tailnet row's own mapping, and only that, is what Tailscale Serve holds for its port.
export function ownsMapping(status: Serve, row: Exposure) {
	return (
		!Option.exists(status.AllowFunnel, permissions => permissions[`${row.hostname}:${row.port}`] === true) &&
		pipe(
			status.Web,
			Option.flatMap(Record.get(`${row.hostname}:${row.port}`)),
			Option.exists(
				value =>
					Record.size(value.Handlers) === 1 &&
					pipe(
						value.Handlers,
						Record.get('/'),
						Option.flatMap(Struct.get('Proxy')),
						Option.exists(proxy => proxy === `http://127.0.0.1:${row.port}`)
					)
			)
		)
	)
}

export function servesPort(status: Serve, port: number) {
	return Option.exists(status.TCP, ports => Record.has(ports, `${port}`))
}

export function exposureUrl(row: Exposure) {
	if (row.kind === 'tailnet') return `https://${row.hostname}:${row.port}`
	return `https://${row.hostname}`
}
