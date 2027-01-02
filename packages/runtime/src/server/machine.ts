import {networkInterfaces} from 'node:os'

import {
	Array,
	Context,
	Effect,
	FileSystem,
	Option,
	Path,
	Predicate,
	Record,
	Redacted,
	Result,
	String,
	flow
} from 'effect'

import {HttpClient, HttpClientRequest} from 'effect/http'
import type {Headers} from 'effect/http'
import {IpNetwork, NetAddress} from 'effect/net'

import {dataRoot} from '#server/store.ts'
import {CLIENT_HEADER} from '#shared/auth.ts'

// Whether an address is one of this machine's own.
export function isMachine(address: string) {
	return Array.some(
		Record.values(networkInterfaces()),
		entries => Predicate.isNotUndefined(entries) && Array.some(entries, entry => entry.address === address)
	)
}

// Tailscale's address ranges.
const V4 = IpNetwork.fromStringUnsafe('100.64.0.0/10')
const V6 = IpNetwork.fromStringUnsafe('fd7a:115c:a1e0::/48')

export function isTailnetAddress(address: string) {
	return Option.exists(
		Result.getSuccess(NetAddress.ipFromString(address)),
		ip => IpNetwork.contains(V4, ip) || IpNetwork.contains(V6, ip)
	)
}

// The key by which Gateway knows the apps of its machine: it makes the file, which only this account reads.
export const machineKeyPath = Effect.gen(function* () {
	return (yield* Path.Path).join(yield* dataRoot, 'gateway', 'machine-key')
})

// That key, for whoever shows or checks it: read each time, so an app that started before Gateway, or a new key, needs no restart.
export const machineKey = Effect.gen(function* () {
	return yield* (yield* FileSystem.FileSystem).readFileString(yield* machineKeyPath)
}).pipe(Effect.option, Effect.map(flow(Option.filter(String.isNonEmpty), Option.map(Redacted.make<string>))))

// Whether an app on this machine calls: it comes from here and shows the key.
export function isApp(headers: Headers.Headers, key: Redacted.Redacted) {
	return isMachine(headers[CLIENT_HEADER] ?? '') && headers['authorization'] === `Bearer ${Redacted.value(key)}`
}

// Makes a client whose calls Gateway and Scope take for an app's on this machine. The key goes where no record prints it and no redirect to another host takes it.
export const asMachine = Effect.gen(function* () {
	const key = Effect.provideContext(machineKey, yield* Effect.context<FileSystem.FileSystem | Path.Path>())
	return (client: HttpClient.HttpClient) =>
		HttpClient.mapRequestEffect(client, request =>
			Effect.map(
				key,
				Option.match({onNone: () => request, onSome: found => HttpClientRequest.bearerToken(request, found)})
			)
		)
})

export const machineClient = Effect.gen(function* () {
	return (yield* asMachine)(Context.get(yield* Effect.context<HttpClient.HttpClient>(), HttpClient.HttpClient))
})
