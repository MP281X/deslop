import {assert, it} from '@effect/vitest'

import {Array, Effect} from 'effect'

import {dockerSource} from './docker.ts'

// `docker ps --all --format '{{json .}}'`, one container per line, as Docker wrote it for a running, healthy, restarting, exited and paused container.
const LISTING = `{"ID":"a","Names":"web","Ports":"","State":"running","Status":"Up 4 minutes"}
{"ID":"b","Names":"db","Ports":"","State":"running","Status":"Up 3 days (healthy)"}
{"ID":"c","Names":"flaky","Ports":"","State":"restarting","Status":"Restarting (1) 2 seconds ago"}
{"ID":"d","Names":"old","Ports":"","State":"exited","Status":"Exited (0) 2 days ago"}
{"ID":"e","Names":"held","Ports":"","State":"paused","Status":"Up 1 hour (Paused)"}`

it.effect(
	'says a container runs while Docker runs or restarts it',
	Effect.fnUntraced(function* () {
		const items = yield* dockerSource(() => Effect.succeed(LISTING))
		assert.deepStrictEqual(
			Array.map(items, item => [item.name, item.kind === 'container' && item.running]),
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
