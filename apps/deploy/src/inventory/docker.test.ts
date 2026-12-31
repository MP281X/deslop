import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, Option, Record, Struct, pipe} from 'effect'

import {Run, dockerSource} from './docker.ts'

import {DeployError} from '#machine/contract.ts'

// A container as Docker lists it.
function container(id: string, name: string, state: string, status: string) {
	return {Id: id, Names: [`/${name}`], Ports: Array.empty<unknown>(), State: state, Status: status}
}

const LISTING = [
	container('a', 'web', 'running', 'Up 4 minutes'),
	container('b', 'db', 'running', 'Up 3 days (healthy)'),
	container('c', 'flaky', 'restarting', 'Restarting (1) 2 seconds ago'),
	container('d', 'old', 'exited', 'Exited (137) 2 days ago'),
	container('e', 'held', 'paused', 'Up 1 hour (Paused)')
]

// Docker listing these containers and saying when each ran: one not given is gone, and of the restarting one it can’t say.
function read(listing: readonly unknown[], runs: Record<string, Run['State']> = {}) {
	return dockerSource({
		containers: Effect.succeed(listing),
		heard: Effect.succeedNone,
		run: id =>
			id === 'c'
				? DeployError.make({message: 'Docker did not answer'})
				: pipe(
						runs,
						Record.get(id),
						Option.map(state => Run.make({State: state})),
						Effect.succeed
					)
	})
}

it.effect(
	'says a container runs while Docker runs or restarts it',
	Effect.fnUntraced(function* () {
		assert.deepStrictEqual(
			Array.map((yield* read(LISTING)).rows, item => [item.name, item.kind === 'container' && item.running]),
			[
				['web', true],
				['db', true],
				['flaky', true],
				['old', false],
				['held', false]
			]
		)
	})
)

it.effect(
	'says when each running container started and each failed one ended, and none when it is gone or Docker can’t say',
	Effect.fnUntraced(function* () {
		const found = yield* read(LISTING, {
			a: {FinishedAt: '0001-01-01T00:00:00Z', StartedAt: '2026-12-14T10:00:00.123456789Z'},
			b: {FinishedAt: '0001-01-01T00:00:00Z', StartedAt: '0001-01-01T00:00:00Z'},
			d: {FinishedAt: '2026-12-15T10:00:00Z', StartedAt: '2026-12-14T10:00:00Z'}
		})
		assert.deepStrictEqual(
			Array.map(found.rows, item => Option.map(item.started, DateTime.formatIso)),
			[Option.some('2026-12-14T10:00:00.123Z'), Option.none(), Option.none(), Option.none(), Option.none()]
		)
		assert.deepStrictEqual(
			Array.map(Array.getSomes(Array.map(found.rows, Struct.get('failure'))), failure => [
				failure.reason,
				Option.map(failure.at, DateTime.formatIso)
			]),
			[
				['Exited with code 1', Option.none()],
				['Exited with code 137 (SIGKILL)', Option.some('2026-12-15T10:00:00.000Z')]
			]
		)
	})
)

it.effect(
	'reads the TCP ports a container publishes to this machine',
	Effect.fnUntraced(function* () {
		const found = yield* read([
			{
				...container('a', 'web', 'exited', 'Exited (0) 2 days ago'),
				Ports: [
					{IP: '0.0.0.0', PublicPort: 8000, Type: 'tcp'},
					{IP: '127.0.0.1', PublicPort: 81, Type: 'tcp'},
					{IP: '::', PublicPort: 8080, Type: 'tcp'},
					{Type: 'tcp'},
					{IP: '0.0.0.0', PublicPort: 7, Type: 'udp'}
				]
			}
		])
		assert.deepStrictEqual(Array.flatMap(found.rows, Struct.get('ports')), [8000, 81])
	})
)

it.effect(
	'keeps the containers it can read beside one it cannot, and counts that one',
	Effect.fnUntraced(function* () {
		const found = yield* read([{Id: 7}, ...LISTING])
		assert.deepStrictEqual([found.rows.length, found.unreadable], [5, 1])
		assert.isTrue(yield* Effect.isFailure(read([{Id: 7}])))
	})
)
