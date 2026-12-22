import {userInfo} from 'node:os'

import {Array, DateTime, Effect, Option, Schedule, Stream, pipe} from 'effect'
import type {Context} from 'effect'

import type {ChildProcessSpawner} from 'effect/process'

import {AppStarts} from './contract.ts'

import {APP_LIFECYCLE_MESSAGES} from '#inventory/contract.ts'
import {followJournal} from '#inventory/journal.ts'
import type {Inventory} from '#inventory/server.ts'
import {DeployError} from '#machine/contract.ts'

// Every app's starts and ends in the last hour, read once; a failed read says so.
export function readStarts(read: Context.Service.Shape<typeof Inventory>['starts']) {
	return Effect.flatMap(DateTime.now, time =>
		Effect.match(read(time), {
			onFailure: error => AppStarts.make({apps: [], error: Option.some(error.message), time}),
			onSuccess: apps => AppStarts.make({apps, error: Option.none(), time})
		})
	)
}

// The same, read again on each lifecycle event and each minute, so a start leaves the hour on time. The cursor stands before the first read, also on a retry. A follower that stops says so and starts again.
export function watchStarts(
	spawner: ChildProcessSpawner.ChildProcessSpawner['Service'],
	read: Context.Service.Shape<typeof Inventory>['starts']
) {
	return pipe(
		DateTime.now,
		Effect.map(now =>
			pipe(
				followJournal(spawner, [
					'--quiet',
					'--no-pager',
					'--follow',
					'--no-tail',
					`--since=@${DateTime.toEpochMillis(now) / 1000}`,
					'--output=json',
					`_UID=${userInfo().uid}`,
					'_SYSTEMD_USER_UNIT=init.scope',
					...Array.map(APP_LIFECYCLE_MESSAGES, id => `MESSAGE_ID=${id}`)
				]),
				Stream.mapError(cause =>
					DeployError.make({cause: Option.some(cause), message: 'The service journal could not be followed.'})
				),
				Stream.concat(
					Stream.fail(DeployError.make({message: 'The service journal stopped following lifecycle events.'}))
				),
				Stream.merge(Stream.drop(Stream.tick('1 minute'), 1)),
				Stream.groupedWithin(64, '250 millis'),
				// The first read waits for no batch, since a page opens on what it says.
				Stream.prepend([Array.empty()])
			)
		),
		Stream.unwrap,
		Stream.mapEffect(() => readStarts(read)),
		Stream.catch(error =>
			Stream.fromEffect(
				Effect.map(DateTime.now, time => AppStarts.make({apps: [], error: Option.some(error.message), time}))
			)
		),
		Stream.repeat(Schedule.spaced('5 seconds'))
	)
}
