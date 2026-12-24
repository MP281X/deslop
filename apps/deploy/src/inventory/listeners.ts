import type {Duration, FileSystem} from 'effect'
import {Array, Effect, HashMap, Option, Struct, Tuple, pipe} from 'effect'

import {loopbackSockets, serviceOf} from './parse.ts'
import type {Command} from './sources.ts'

import {DeployError} from '#machine/contract.ts'

// The listeners 127.0.0.1 reaches, all of them or a failure.
export function readSockets(command: Command, timeout: Duration.Input) {
	return Effect.flatMap(command('ss', ['-H', '-lntup'], timeout), text =>
		pipe(
			loopbackSockets(text),
			Effect.fromOption,
			Effect.mapError(() => DeployError.make({message: 'A listening port could not be read'}))
		)
	)
}

// The ports each service's processes listen on. A process that cannot be read any more names no service.
export const heldPorts = Effect.fn('Inventory.heldPorts')(function* (command: Command, fs: FileSystem.FileSystem) {
	const sockets = yield* readSockets(command, '3 seconds')
	const services = yield* pipe(
		sockets,
		Array.flatMap(Struct.get('processes')),
		Array.dedupe,
		Effect.forEach(
			pid =>
				pipe(
					fs.readFileString(`/proc/${pid}/cgroup`),
					Effect.map(cgroup => Tuple.make(pid, serviceOf(cgroup))),
					Effect.option
				),
			{concurrency: 8}
		),
		Effect.map(Array.getSomes),
		Effect.map(HashMap.fromIterable)
	)
	return Array.flatMap(sockets, socket =>
		pipe(
			socket.processes,
			Array.map(pid => Option.flatten(HashMap.get(services, pid))),
			Array.getSomes,
			Array.map(service => ({port: socket.port, service}))
		)
	)
})

export type HeldPort = Effect.Success<ReturnType<typeof heldPorts>>[number]
