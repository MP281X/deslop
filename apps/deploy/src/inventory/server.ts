import {hostname, userInfo} from 'node:os'

import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Exit,
	FileSystem,
	Filter,
	Function,
	Layer,
	Option,
	Ref,
	Struct,
	pipe,
	String
} from 'effect'

import {ChildProcessSpawner} from 'effect/process'

import {round} from '@deslop/runtime/server/rounds'

import {inventorySources} from './collection.ts'
import {APP_LIFECYCLE_MESSAGES, Snapshot} from './contract.ts'
import {heldPorts} from './listeners.ts'
import {appUnit, startsByApp} from './parse.ts'
import {ownerOf} from './shared.ts'
import {commandRunner} from './sources.ts'

// What an entry says of a run.
const LIFECYCLE_FIELDS = [
	'--output=json',
	'--output-fields=MESSAGE_ID,USER_INVOCATION_ID,USER_UNIT,UNIT_RESULT,EXIT_STATUS,MEMORY_PEAK'
] as const

export class Inventory extends Context.Service<Inventory>()('@deslop/deploy/inventory/server/Inventory', {
	make: Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
		const command = commandRunner(spawner)
		const uid = userInfo().uid
		const host = Array.headNonEmpty(String.split(hostname(), '.'))
		const machineSources = yield* inventorySources(command)
		const services = yield* Effect.cachedWithTTL(machineSources.services, '4 seconds')

		// The last hour of starts as the journal told it, with the entries it was read for.
		const lastStarts = yield* Ref.make({moved: '', read: ''})
		const lifecycleFilters = Array.map(APP_LIFECYCLE_MESSAGES, id => `MESSAGE_ID=${id}`)
		function lifecycle(units: readonly string[], args: readonly string[]) {
			return command('journalctl', [
				'--quiet',
				'--no-pager',
				'--boot',
				...args,
				...Array.map(units, unit => `USER_UNIT=${unit}`),
				`_UID=${uid}`,
				'_SYSTEMD_USER_UNIT=init.scope',
				...lifecycleFilters
			])
		}
		// One look serves everyone who asks within five seconds.
		const snapshot = yield* Effect.gen(function* () {
			const [units, docker] = yield* Effect.all([services, machineSources.docker], {concurrency: 'unbounded'})
			const sources = [...units, docker]
			const items = Array.flatMap(sources, Struct.get('items'))
			yield* Effect.annotateCurrentSpan('failed', Array.length(Array.filter(items, item => item.health === 'error')))
			return Snapshot.make({host, items, sources: Array.map(sources, Struct.get('source')), time: yield* DateTime.now})
		}).pipe(
			// Every viewer shares it, so it is no part of the request that happened to ask first.
			look => round('Inventory.snapshot', {changed: Function.constFalse}, look),
			Effect.cachedWithTTL(Duration.seconds(5))
		)
		const serviceItems = Effect.map(services, Array.flatMap(Struct.get('items')))
		// Kept, since the alerts ask every half minute and an app is seldom installed. An answer without any may only be late.
		const appUnits = yield* pipe(
			serviceItems,
			Effect.map(Array.filterMap(Filter.fromPredicateOption(item => Option.flatMap(ownerOf(item), appUnit)))),
			Effect.cachedWithTTL(exit =>
				Exit.isSuccess(exit) && Array.isArrayNonEmpty(exit.value) ? Duration.minutes(5) : Duration.zero
			)
		)
		return {
			// The last words of a unit's last run, or of the one before it, for the server alone.
			log: Effect.fn('Inventory.log')((of: {readonly previous: boolean; readonly unit: string}) =>
				command(
					'journalctl',
					[
						'--quiet',
						'--no-pager',
						'--output=cat',
						'--lines=80',
						`--invocation=${of.previous ? -1 : 0}`,
						`--user-unit=${of.unit}`
					],
					{timeout: '3 seconds'}
				)
			),
			// The ports each service holds, which only an agent's list shows.
			ports: heldPorts(command, fs),
			serviceItems,
			snapshot,
			// The starts and ends of the last hour. Which apps had one is asked first, then each of those is read alone: its restarts stand at least three seconds apart, so its hour fits what a command may answer, which every app's together or a whole boot may not. While the first answer stays the same, so does the hour: a line more or less is an entry that came or left, and the cursor names the last one.
			starts: Effect.fn('Inventory.starts')(function* (time: DateTime.Utc) {
				const units = yield* appUnits
				yield* Effect.annotateCurrentSpan('units', units.length)
				if (Array.isArrayEmpty(units)) return []
				const after = DateTime.subtractDuration(time, Duration.hours(1))
				const since = `@${DateTime.toEpochMillis(after) / 1000}`
				const moved = yield* lifecycle(units, [
					`--since=${since}`,
					'--output=cat',
					'--output-fields=USER_UNIT',
					'--show-cursor'
				])
				const last = yield* Ref.get(lastStarts)
				if (moved === last.moved) return startsByApp(last.read, {after, now: time})
				const [read, failed] = yield* pipe(
					units,
					Array.filter(unit => String.includes(moved, unit)),
					// The entries just before the hour tell a restart from a first start, and when a run that ended began.
					Effect.partition(
						unit =>
							Effect.all(
								[
									lifecycle([unit], [`--until=${since}`, '--lines=12', ...LIFECYCLE_FIELDS]),
									lifecycle([unit], [`--since=${since}`, ...LIFECYCLE_FIELDS])
								],
								{concurrency: 'unbounded'}
							),
						{concurrency: 4}
					)
				)
				// One app missing would read as calm.
				if (Array.isArrayNonEmpty(failed)) return yield* failed[0]
				const lines = pipe(read, Array.flatten, Array.join('\n'))
				yield* Ref.set(lastStarts, {moved, read: lines})
				return startsByApp(lines, {after, now: time})
			})
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
