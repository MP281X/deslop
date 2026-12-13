import {userInfo} from 'node:os'

import {Array, DateTime, Effect, Function, Option, Result, Schedule, Stream} from 'effect'
import type {Context} from 'effect'

import type {ChildProcessSpawner} from 'effect/process'

import type {AppHour} from './contract.ts'
import type {WatchRestarts} from './processes.ts'

import {APP_LIFECYCLE_MESSAGES} from '#inventory/contract.ts'
import type {AppRequest} from '#inventory/contract.ts'
import {followJournal} from '#inventory/journal.ts'
import {appUnit} from '#inventory/parse.ts'
import type {Inventory} from '#inventory/server.ts'
import {DeployError} from '#machine/contract.ts'

// Only systemd lifecycle events wake the restart query. The follow cursor starts before the first read.
export function watchJournal(
	spawner: ChildProcessSpawner.ChildProcessSpawner['Service'],
	read: Context.Service.Shape<typeof Inventory>['restarts']
) {
	const uid = userInfo().uid
	return ((input: AppRequest) =>
		Option.match(appUnit(input.id), {
			onNone: () => Stream.succeed(Result.succeed<AppHour['restarts']>([])),
			onSome: unit =>
				Stream.unwrap(
					Effect.gen(function* () {
						const since = DateTime.toEpochMillis(yield* DateTime.now) / 1000
						return Stream.succeed(undefined).pipe(
							Stream.concat(
								followJournal(spawner, [
									'--quiet',
									'--no-pager',
									'--follow',
									'--no-tail',
									`--since=@${since}`,
									'--output=json',
									`USER_UNIT=${unit}`,
									`_UID=${uid}`,
									'_SYSTEMD_USER_UNIT=init.scope',
									...Array.map(APP_LIFECYCLE_MESSAGES, id => `MESSAGE_ID=${id}`)
								]).pipe(Stream.groupedWithin(64, '250 millis'), Stream.map(Function.constUndefined))
							),
							Stream.mapError(cause =>
								DeployError.make({cause: Option.some(cause), message: 'The service journal could not be followed.'})
							),
							Stream.concat(
								Stream.fail(
									DeployError.make({
										cause: Option.none(),
										message: 'The service journal stopped following lifecycle events.'
									})
								)
							),
							Stream.mapEffect(() => Effect.flatMap(DateTime.now, time => read(input, time))),
							Stream.map(Result.succeed)
						)
					})
				).pipe(
					Stream.catch(error => Stream.succeed(Result.fail(error))),
					Stream.repeat(Schedule.spaced('5 seconds'))
				)
		})) satisfies WatchRestarts
}
