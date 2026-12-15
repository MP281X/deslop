import {userInfo} from 'node:os'

import {Array, DateTime, Effect, Function, Option, Result, Schedule, Stream} from 'effect'
import type {Context} from 'effect'

import type {ChildProcessSpawner} from 'effect/process'

import {AppStarts} from './contract.ts'
import type {AppHour} from './contract.ts'
import type {WatchRestarts} from './processes.ts'

import {APP_LIFECYCLE_MESSAGES} from '#inventory/contract.ts'
import type {AppRequest} from '#inventory/contract.ts'
import {followJournal} from '#inventory/journal.ts'
import {appUnit} from '#inventory/parse.ts'
import type {Inventory} from '#inventory/server.ts'
import {DeployError} from '#machine/contract.ts'

// Capture the cursor before the first read, including on retries. A stopped follower is a failed read.
function lifecycle(spawner: ChildProcessSpawner.ChildProcessSpawner['Service'], units: readonly string[]) {
	const uid = userInfo().uid
	return Stream.unwrap(
		Effect.map(DateTime.now, now =>
			followJournal(spawner, [
				'--quiet',
				'--no-pager',
				'--follow',
				'--no-tail',
				`--since=@${DateTime.toEpochMillis(now) / 1000}`,
				'--output=json',
				...units,
				`_UID=${uid}`,
				'_SYSTEMD_USER_UNIT=init.scope',
				...Array.map(APP_LIFECYCLE_MESSAGES, id => `MESSAGE_ID=${id}`)
			])
		)
	).pipe(
		Stream.mapError(cause =>
			DeployError.make({cause: Option.some(cause), message: 'The service journal could not be followed.'})
		),
		Stream.concat(Stream.fail(DeployError.make({message: 'The service journal stopped following lifecycle events.'})))
	)
}

// Only systemd lifecycle events wake the restart query. The follow cursor starts before the first read.
export function watchJournal(
	spawner: ChildProcessSpawner.ChildProcessSpawner['Service'],
	read: Context.Service.Shape<typeof Inventory>['restarts']
) {
	return ((input: AppRequest) =>
		Option.match(appUnit(input.id), {
			onNone: () => Stream.succeed(Result.succeed<AppHour['restarts']>([])),
			onSome: unit =>
				lifecycle(spawner, [`USER_UNIT=${unit}`]).pipe(
					Stream.groupedWithin(64, '250 millis'),
					Stream.map(Function.constUndefined),
					Stream.merge(Stream.succeed(undefined)),
					Stream.mapEffect(() => Effect.flatMap(DateTime.now, time => read(input, time))),
					Stream.map(Result.succeed),
					Stream.catch(error => Stream.succeed(Result.fail(error))),
					Stream.repeat(Schedule.spaced('5 seconds'))
				)
		})) satisfies WatchRestarts
}

// Every app's starts in the last hour, read again on each lifecycle event and each minute, so a start leaves the hour on time. A failed read says so and keeps trying.
export function watchStarts(
	spawner: ChildProcessSpawner.ChildProcessSpawner['Service'],
	read: Context.Service.Shape<typeof Inventory>['starts']
) {
	const reading = Effect.gen(function* () {
		const time = yield* DateTime.now
		return AppStarts.make({apps: yield* read(time), error: Option.none(), time})
	})
	return lifecycle(spawner, []).pipe(
		Stream.merge(Stream.tick('1 minute')),
		Stream.groupedWithin(64, '250 millis'),
		Stream.mapEffect(() => reading),
		Stream.catch(error =>
			Stream.fromEffect(
				Effect.map(DateTime.now, time => AppStarts.make({apps: [], error: Option.some(error.message), time}))
			)
		),
		Stream.repeat(Schedule.spaced('5 seconds'))
	)
}
