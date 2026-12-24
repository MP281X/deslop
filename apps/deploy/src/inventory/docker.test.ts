import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, Option, String, Struct, pipe} from 'effect'

import {containerRuns, dockerSource} from './docker.ts'

// `docker ps --all --format '{{json .}}'`, one container per line, as Docker wrote it for a running, healthy, restarting, exited and paused container.
const LISTING = `{"ID":"a","Names":"web","Ports":"","State":"running","Status":"Up 4 minutes"}
{"ID":"b","Names":"db","Ports":"","State":"running","Status":"Up 3 days (healthy)"}
{"ID":"c","Names":"flaky","Ports":"","State":"restarting","Status":"Restarting (1) 2 seconds ago"}
{"ID":"d","Names":"old","Ports":"","State":"exited","Status":"Exited (0) 2 days ago"}
{"ID":"e","Names":"held","Ports":"","State":"paused","Status":"Up 1 hour (Paused)"}`

it.effect(
	'says a container runs while Docker runs or restarts it',
	Effect.fnUntraced(function* () {
		const read = yield* dockerSource(() => Effect.succeed(LISTING))
		assert.deepStrictEqual(
			Array.map(read.rows, item => [item.name, item.kind === 'container' && item.running]),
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
	'says when each running container started and each failed one ended, by the ID the listing shows, and none when Docker can’t say',
	Effect.fnUntraced(function* () {
		const inspected =
			'a0f1 2026-12-14T10:00:00.123456789Z 0001-01-01T00:00:00Z\nb0e2 0001-01-01T00:00:00Z 0001-01-01T00:00:00Z\nd3c4 2026-12-14T10:00:00Z 2026-12-15T10:00:00Z'
		const read = yield* dockerSource((_, args) =>
			Effect.succeed(
				args[0] === 'inspect'
					? inspected
					: pipe(
							LISTING,
							String.replace('"ID":"a"', '"ID":"a0"'),
							String.replace('"ID":"b"', '"ID":"b0"'),
							String.replace('Exited (0)', 'Exited (137)')
						)
			)
		)
		assert.deepStrictEqual(
			Array.map(read.rows, item => [item.name, Option.map(item.started, DateTime.formatIso)]),
			[
				['web', Option.some('2026-12-14T10:00:00.123Z')],
				['db', Option.none()],
				['flaky', Option.none()],
				['old', Option.none()],
				['held', Option.none()]
			]
		)
		assert.deepStrictEqual(
			Array.map(Array.getSomes(Array.map(read.rows, Struct.get('failure'))), failure => [
				failure.reason,
				Option.map(failure.at, DateTime.formatIso)
			]),
			[['Exited with code 137 (SIGKILL)', Option.some('2026-12-15T10:00:00.000Z')]]
		)
		assert.deepStrictEqual(containerRuns('garbage\n', ['a0']), {})
	})
)

function published(ports: string) {
	return Effect.map(
		dockerSource(() =>
			Effect.succeed(`{"ID":"a","Names":"web","Ports":"${ports}","State":"exited","Status":"Exited (0) 2 days ago"}`)
		),
		read => [
			pipe(
				read.rows,
				Array.map(Struct.get('bindings')),
				Array.getSomes,
				Array.flatten,
				Array.map(Struct.get('address'))
			),
			read.unreadable
		]
	)
}

it.effect(
	'reads every published port, a range on each of its ports, and counts a container with one it cannot read',
	Effect.fnUntraced(function* () {
		assert.deepStrictEqual(
			yield* published('0.0.0.0:8000-8001->80-81/tcp, [::]:8080->80/tcp, :::9000->90/udp, 443/tcp, 0.0.0.0:7->7/sctp'),
			[['0.0.0.0:8000', '0.0.0.0:8001', '[::]:8080', ':::9000'], 0]
		)
		assert.deepStrictEqual(yield* published('127.0.0.1:8080->bad/tcp, 127.0.0.1:81->81/tcp'), [['127.0.0.1:81'], 1])
		assert.deepStrictEqual(yield* published('127.0.0.1:8080=>80/tcp, 9000-9001/tcp'), [[], 1])
	})
)

it.effect(
	'keeps the containers it can read beside one it cannot, and counts that one',
	Effect.fnUntraced(function* () {
		const read = yield* dockerSource(() => Effect.succeed(`{"ID":7}\n${LISTING}`))
		assert.deepStrictEqual([read.rows.length, read.unreadable], [5, 1])
		assert.isTrue(yield* Effect.isFailure(dockerSource(() => Effect.succeed('{"ID":7}'))))
	})
)
