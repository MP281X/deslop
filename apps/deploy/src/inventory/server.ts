import {hostname, userInfo} from 'node:os'

import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	FileSystem,
	Function,
	Layer,
	Option,
	Ref,
	String,
	Struct,
	SynchronizedRef,
	pipe
} from 'effect'

import {ChildProcessSpawner} from 'effect/process'

import {APP_NAMES} from '@deslop/components/apps'
import {round} from '@deslop/runtime/server/rounds'

import {inventorySources} from './collection.ts'
import {APP_LIFECYCLE_MESSAGES} from './contract.ts'
import type {AppLifecycleEvent, Snapshot} from './contract.ts'
import {Docker} from './docker.ts'
import {heldPorts} from './listeners.ts'
import {keepRecent, startsByApp} from './parse.ts'
import {lifecycleOf} from './runs.ts'
import {commandRunner} from './sources.ts'

import {Exposures} from '#exposures/server.ts'

// The starts and ends systemd wrote down of the runs of every app.
const LIFECYCLE = [
	'--quiet',
	'--no-pager',
	'--boot',
	'--output=json',
	'--output-fields=MESSAGE_ID,USER_INVOCATION_ID,USER_UNIT,UNIT_RESULT,EXIT_STATUS,MEMORY_PEAK',
	'--show-cursor',
	// More than an hour of one app that keeps crashing, and well inside what a command may answer.
	'--lines=6000',
	'_SYSTEMD_USER_UNIT=init.scope',
	...Array.map(APP_LIFECYCLE_MESSAGES, id => `MESSAGE_ID=${id}`)
]

const APP_UNITS = Array.map(APP_NAMES, app => `USER_UNIT=deslop-${app}.service`)

type Journal = {readonly cursor: Option.Option<string>; readonly entries: readonly AppLifecycleEvent[]}

// Where a reading of the journal ended.
function cursorOf(text: string) {
	return pipe(
		text,
		String.match(/^-- cursor: (?<cursor>.+)$/mu),
		Option.flatMap(found => Option.fromUndefinedOr(found.groups?.['cursor']))
	)
}

export class Inventory extends Context.Service<Inventory>()('@deslop/deploy/inventory/server/Inventory', {
	make: Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
		const command = commandRunner(spawner)
		const uid = userInfo().uid
		const host = Array.headNonEmpty(String.split(hostname(), '.'))
		const machineSources = yield* inventorySources(command, yield* Docker)
		const exposures = yield* Exposures
		const services = yield* Effect.cachedWithTTL(machineSources.services, '4 seconds')

		function readJournal(...matches: readonly string[]) {
			return command('journalctl', [...LIFECYCLE, `_UID=${uid}`, ...matches])
		}
		// The last hour of the journal and where it was read to, so each reading asks only for what was written since.
		const journal = yield* SynchronizedRef.make<Journal>({cursor: Option.none(), entries: []})
		const readOn = Effect.fnUntraced(function* (held: Journal, after: DateTime.Utc) {
			if (Option.isNone(held.cursor)) {
				// At first each app is read alone, or one that keeps crashing would leave no room for the others. The place to read on from is taken before them: an entry read twice counts once.
				const cursor = cursorOf(yield* readJournal(...APP_UNITS, '--lines=1'))
				const texts = yield* Effect.all(
					Array.map(APP_UNITS, unit => readJournal(unit)),
					{concurrency: 4}
				)
				return {cursor, entries: keepRecent(Array.flatMap(texts, lifecycleOf), after)}
			}
			const text = yield* readJournal(...APP_UNITS, `--after-cursor=${held.cursor.value}`)
			return {
				cursor: Option.orElse(cursorOf(text), () => held.cursor),
				entries: keepRecent([...held.entries, ...lifecycleOf(text)], after)
			}
		})
		// One look serves everyone who asks within four seconds, so each five-second round takes its own.
		const scan = yield* Effect.gen(function* () {
			const [units, docker] = yield* Effect.all([services, machineSources.docker], {concurrency: 'unbounded'})
			const sources = [...units, docker]
			const items = Array.flatMap(sources, Struct.get('items'))
			yield* Effect.annotateCurrentSpan('failed', Array.countBy(items, Struct.get('failed')))
			return {errors: Array.flatMap(sources, Struct.get('errors')), host, items}
		}).pipe(
			// Every viewer shares it, so it is no part of the request that happened to ask first.
			look => round('Inventory.snapshot', {changed: Function.constFalse}, look),
			Effect.cachedWithTTL(Duration.seconds(4))
		)
		const sites = yield* Ref.make<Snapshot['exposures']>([])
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
			serviceItems: Effect.map(services, Array.flatMap(Struct.get('items'))),
			// The exposures as they stand now, the last ones read while they cannot be, or an app whose site is down would look fine.
			snapshot: Effect.gen(function* () {
				const found = yield* scan
				const error = yield* exposures.items.pipe(
					Effect.flatMap(items => Ref.set(sites, items)),
					Effect.match({onFailure: cause => [`Exposures: ${cause.message}`], onSuccess: Array.empty<string>})
				)
				return {...found, errors: [...found.errors, ...error], exposures: yield* Ref.get(sites)} satisfies Snapshot
			}),
			// The starts and ends of the last hour.
			starts: Effect.fn('Inventory.starts')(function* (time: DateTime.Utc) {
				const after = DateTime.subtractDuration(time, Duration.hours(1))
				const read = yield* SynchronizedRef.updateAndGetEffect(journal, held => readOn(held, after))
				yield* Effect.annotateCurrentSpan('entries', read.entries.length)
				return startsByApp(read.entries, {after, now: time})
			})
		}
	})
}) {
	static readonly layer = Layer.provide(Layer.effect(this, this.make), Docker.layer)
}
