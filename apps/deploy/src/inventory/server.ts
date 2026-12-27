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
import {ageOf} from '@deslop/components/format'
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

const MAX_LINES = 6000

// The starts and ends systemd wrote down of the runs of every app.
const LIFECYCLE = [
	'--quiet',
	'--no-pager',
	'--user',
	'--output=json',
	'--output-fields=MESSAGE_ID,USER_INVOCATION_ID,USER_UNIT,UNIT_RESULT,EXIT_STATUS,MEMORY_PEAK',
	'--show-cursor',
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

		function readJournal(...matches: readonly string[]) {
			return command('journalctl', [...LIFECYCLE, `_UID=${uid}`, ...matches])
		}
		// The last week of the journal and where it was read to, so each reading asks only for what was written since.
		const journal = yield* SynchronizedRef.make<Journal>({cursor: Option.none(), entries: []})
		const readOn = Effect.fnUntraced(function* (held: Journal, after: DateTime.Utc) {
			if (Option.isNone(held.cursor)) {
				const since = `@${Math.floor(DateTime.toEpochMillis(after) / 1000)}`
				// The place to read on from is taken before the week from the active journal: an entry read twice counts once.
				const cursor = cursorOf(
					yield* command('journalctl', ['--quiet', '--no-pager', '--user', '--lines=0', '--show-cursor'])
				)
				const whole = yield* readJournal(`--since=${since}`, `--lines=${MAX_LINES}`, ...APP_UNITS)
				// When one crashing app fills the cap, read each app alone so it leaves room for the others.
				const week =
					String.split(whole, '\n').length < MAX_LINES
						? lifecycleOf(whole)
						: Array.flatMap(
								yield* Effect.all(
									Array.map(APP_UNITS, unit => readJournal(`--since=${since}`, `--lines=${MAX_LINES}`, unit)),
									{concurrency: 4}
								),
								lifecycleOf
							)
				// Every app needs the few entries before the week that tell a restart from a first start and when a run that stops later began.
				const before = Array.flatMap(
					yield* Effect.all(
						Array.map(APP_UNITS, unit => readJournal(`--until=${since}`, '--lines=12', unit)),
						{concurrency: 4}
					),
					lifecycleOf
				)
				return {cursor, entries: keepRecent([...before, ...week], after)}
			}
			const text = yield* readJournal(`--lines=+${MAX_LINES}`, ...APP_UNITS, `--after-cursor=${held.cursor.value}`)
			return {
				cursor: Option.orElse(cursorOf(text), () => held.cursor),
				entries: keepRecent([...held.entries, ...lifecycleOf(text)], after)
			}
		})
		// One look serves everyone who asks within four seconds, so each five-second round takes its own.
		const scan = yield* Effect.gen(function* () {
			const [units, docker] = yield* Effect.all([machineSources.services, machineSources.docker], {
				concurrency: 'unbounded'
			})
			const sources = [...units, docker]
			const items = Array.flatMap(sources, Struct.get('items'))
			yield* Effect.annotateCurrentSpan('failed', Array.countBy(items, Struct.get('failed')))
			return {errors: Array.flatMap(sources, Struct.get('errors')), host, items}
		}).pipe(
			// Every viewer shares it, so it is no part of the request that happened to ask first.
			look => round('Inventory.snapshot', {changed: Function.constFalse}, look),
			Effect.cachedWithTTL(Duration.seconds(4))
		)
		const sites = yield* Ref.make<{readonly at: DateTime.Utc; readonly items: Snapshot['exposures']}>({
			at: yield* DateTime.now,
			items: []
		})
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

			// The exposures as they stand now, the last ones read while they cannot be, or an app whose site is down would look fine.
			snapshot: Effect.gen(function* () {
				const found = yield* scan
				const now = yield* DateTime.now
				const items = yield* Effect.option(exposures.items)
				if (Option.isSome(items)) yield* Ref.set(sites, {at: now, items: items.value})
				const last = yield* Ref.get(sites)
				return {
					...found,
					errors: Option.isSome(items) ? found.errors : [...found.errors, `Exposures: ${ageOf(last.at, now)}`],
					exposures: last.items
				} satisfies Snapshot
			}),
			// The starts and ends of the last hour, and the crashes of the last week.
			starts: Effect.fn('Inventory.starts')(function* (time: DateTime.Utc) {
				const read = yield* SynchronizedRef.updateAndGetEffect(journal, held =>
					readOn(held, DateTime.subtract(time, {weeks: 1}))
				)
				yield* Effect.annotateCurrentSpan('entries', read.entries.length)
				return startsByApp(read.entries, {after: DateTime.subtract(time, {hours: 1}), now: time})
			})
		}
	})
}) {
	static readonly layer = Layer.provide(Layer.effect(this, this.make), Docker.layer)
}
