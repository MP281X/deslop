import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, Option, String, Struct, pipe} from 'effect'

import {containerRuns, dockerSource, inspected} from './docker.ts'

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
		const runs =
			'a0f1 2026-12-14T10:00:00.123456789Z 0001-01-01T00:00:00Z\nb0e2 0001-01-01T00:00:00Z 0001-01-01T00:00:00Z\nd3c4 2026-12-14T10:00:00Z 2026-12-15T10:00:00Z'
		const read = yield* dockerSource((_, args) =>
			Effect.succeed(
				args[0] === 'inspect'
					? runs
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

it.effect(
	'reads the TCP ports a container publishes to this machine, a range on each of its ports',
	Effect.fnUntraced(function* () {
		const ports = '0.0.0.0:8000-8001->80-81/tcp, 127.0.0.1:81->81/tcp, [::]:8080->80/tcp, 443/tcp, 0.0.0.0:7->7/udp'
		const read = yield* dockerSource(() =>
			Effect.succeed(`{"ID":"a","Names":"web","Ports":"${ports}","State":"exited","Status":"Exited (0) 2 days ago"}`)
		)
		assert.deepStrictEqual(Array.flatMap(read.rows, Struct.get('ports')), [8000, 8001, 81])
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

it('keeps what Docker says of the other containers when some went meanwhile, and nothing when it failed', () => {
	const stdout = 'a0f1 2026-12-14T10:00:00Z 0001-01-01T00:00:00Z\n'
	const gone = 'error: no such object: b0\nError: No such object: c0\n'
	assert.deepStrictEqual(inspected({code: 1, stderr: gone, stdout}), Option.some(stdout))
	assert.deepStrictEqual(
		inspected({code: 1, stderr: `${gone}Cannot connect to the Docker daemon\n`, stdout}),
		Option.none()
	)
	assert.deepStrictEqual(inspected({code: 1, stderr: '', stdout}), Option.none())
})
