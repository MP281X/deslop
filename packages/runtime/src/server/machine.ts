import {networkInterfaces} from 'node:os'

import {Array, Effect, FileSystem, Option, Path, Predicate, Record} from 'effect'

import {HttpClient, HttpClientRequest} from 'effect/http'

import {dataRoot} from '#server/store.ts'

// Whether an address is one of this machine's own.
export function isMachine(address: string) {
	return Array.some(
		Record.values(networkInterfaces()),
		entries => Predicate.isNotUndefined(entries) && Array.some(entries, entry => entry.address === address)
	)
}

// The key by which Gateway knows the apps of its machine: it makes the file, which only this account reads.
export const machineKeyPath = Effect.gen(function* () {
	return (yield* Path.Path).join(yield* dataRoot, 'gateway', 'machine-key')
})

// Makes a client whose calls Gateway takes for an app's on this machine. The key is read for each call, so an app that started before Gateway, or a new key, needs no restart. It goes where no record prints it and no redirect to another host takes it.
export const asMachine = Effect.gen(function* () {
	const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>()
	const key = Effect.gen(function* () {
		return yield* (yield* FileSystem.FileSystem).readFileString(yield* machineKeyPath)
	}).pipe(Effect.option, Effect.provideContext(services))
	return (client: HttpClient.HttpClient) =>
		HttpClient.mapRequestEffect(client, request =>
			Effect.map(
				key,
				Option.match({onNone: () => request, onSome: found => HttpClientRequest.bearerToken(request, found)})
			)
		)
})
