import {
	Array,
	DateTime,
	Effect,
	Function,
	HashMap,
	HashSet,
	Number,
	Option,
	Record,
	Ref,
	Schema,
	Struct,
	pipe
} from 'effect'

import {ChildProcessSpawner} from 'effect/process'

import {executeProcess} from '@deslop/runtime/server/process'

import {InventoryItem, ItemId, Timer, UnitId} from './contract.ts'
import type {ServiceScope} from './contract.ts'
import {jobUnit, ownedUnits, packagedUnits, readRows, unitFailures, unitProperties, unitStarts} from './parse.ts'
import type {Read} from './parse.ts'
import {alwaysListed} from './shared.ts'

import {DeployError} from '#machine/contract.ts'

// A command that hangs is killed within its source's ten seconds; optional metadata names a shorter wait so a stall drops only itself.
export function commandRunner(spawner: ChildProcessSpawner.ChildProcessSpawner['Service']) {
	return function command(name: string, args: string[], options: Parameters<typeof executeProcess>[2] = {}) {
		return executeProcess(name, args, {timeout: '10 seconds', ...options}).pipe(
			Effect.mapError(cause =>
				DeployError.make({cause: Option.some(cause), message: `Could not run ${name}; inspect Deploy's process logs.`})
			),
			Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner)
		)
	}
}

export type Command = ReturnType<typeof commandRunner>

// A service, as `systemctl list-units --output=json` lists it.
class Unit extends Schema.Class<Unit, {readonly brand: unique symbol}>('deploy/Unit')({
	active: Schema.String,
	sub: Schema.String,
	unit: UnitId
}) {}

function readUnits(rows: readonly unknown[]) {
	return Effect.fromResult(readRows(Array.map(rows, row => Schema.decodeUnknownResult(Unit)(row))))
}

export const TimerMicros = Schema.Finite.check(Schema.isBetween({maximum: Number.decrement(2 ** 53), minimum: 1}))

// Whose it is, where its unit file came from, when its run began and why it stopped.
const PROPERTIES = Array.join(
	[
		'Id',
		'LoadState',
		'Slice',
		'TriggeredBy',
		'Type',
		'FragmentPath',
		'ActiveEnterTimestamp',
		'ActiveState',
		'SubState',
		'Result',
		'ExecMainCode',
		'ExecMainStatus',
		'StateChangeTimestamp'
	],
	','
)

// A unit waiting out its restart after a crash is in trouble, as a failed one is.
function isFailing(row: Unit) {
	return row.active === 'failed' || row.sub === 'auto-restart'
}

// The services of a scope; `failed` remembers which of the system's ever were, since one that comes and goes is asked when it came back.
export const units = Effect.fn('Sources.units')(function* (
	command: Command,
	scope: ServiceScope,
	failed: Ref.Ref<HashSet.HashSet<UnitId>>
) {
	const scopeFlags = scope === 'system' ? Array.empty<string>() : ['--user']
	yield* Effect.annotateCurrentSpan({scope})
	function show(names: readonly string[], options: Parameters<Command>[2] = {}) {
		return command(
			'systemctl',
			[...scopeFlags, 'show', '--all', `--property=${PROPERTIES}`, '--timestamp=unix', '--', ...names],
			options
		)
	}
	// Only a known next start participates in ordering; a malformed timer cannot hide a different timer's valid target.
	const timers = command('systemctl', [...scopeFlags, 'list-timers', '--all', '--output=json', '--no-pager']).pipe(
		Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Schema.Unknown)))),
		Effect.map(Array.filterMap(item => Schema.decodeUnknownResult(Timer)(item))),
		Effect.map(
			Array.reduce(HashMap.empty<UnitId, Option.Option<DateTime.Utc>>(), (scheduled, timer) =>
				pipe(
					timer.activates,
					Option.filter(jobUnit),
					Option.match({
						onNone: () => scheduled,
						onSome: unit =>
							HashMap.set(
								scheduled,
								unit,
								pipe(
									[
										Option.flatten(HashMap.get(scheduled, unit)),
										pipe(
											timer.next,
											Option.flatMap(Schema.decodeUnknownOption(TimerMicros)),
											Option.map(micros => DateTime.makeUnsafe(Math.floor(micros / 1000)))
										)
									],
									Array.getSomes,
									Array.match({
										onEmpty: Option.none,
										onNonEmpty: values => Option.some(Array.min(values, DateTime.Order))
									})
								)
							)
					})
				)
			)
		)
	)
	// The user's services are few: one answer names them all and says everything of them, at one moment.
	const user = Effect.gen(function* () {
		const read = yield* Effect.all({scheduled: timers, text: show(['*.service'])}, {concurrency: 'unbounded'})
		const listed = yield* readUnits(
			Array.map(unitProperties(read.text), fields => ({
				active: fields['ActiveState'],
				sub: fields['SubState'],
				unit: fields['Id']
			}))
		)
		return {about: Option.some(read.text), listed, scheduled: read.scheduled}
	})
	// The system's are many and slow to ask about, and only one that failed since Deploy started, or is always listed, is ever shown.
	const system = Effect.gen(function* () {
		const listed = yield* pipe(
			command('systemctl', ['list-units', '--all', '--type=service', '--output=json', '--no-pager']),
			Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Schema.Unknown)))),
			Effect.flatMap(readUnits)
		)
		const names = yield* pipe(
			listed.rows,
			Array.filter(row => isFailing(row) || alwaysListed(row.unit)),
			Array.map(Struct.get('unit')),
			shown => Ref.updateAndGet(failed, HashSet.union(HashSet.fromIterable(shown))),
			Effect.map(Array.fromIterable)
		)
		if (Array.isArrayEmpty(names)) {
			return {about: Option.none<string>(), listed, scheduled: HashMap.empty<UnitId, Option.Option<DateTime.Utc>>()}
		}
		// Unread, no service disappears: it has no start and no reason.
		return {
			listed,
			...(yield* Effect.all(
				{about: Effect.option(show(names, {timeout: '3 seconds'})), scheduled: timers},
				{concurrency: 'unbounded'}
			))
		}
	})
	const read = yield* scope === 'user' ? user : system
	yield* Effect.annotateCurrentSpan('count', read.listed.rows.length)
	const text = Option.getOrElse(read.about, Function.constant(''))
	const owned = ownedUnits(text)
	const failures = unitFailures(text)
	const packaged = packagedUnits(text)
	const starts = unitStarts(text)
	return {
		rows: Array.map(read.listed.rows, row =>
			InventoryItem.make({
				active: row.active === 'active',
				failure: Record.get(failures, row.unit),
				// A unit waiting out its restart after a crash is in trouble, not stopped: it stays listed between its runs.
				health: isFailing(row) ? ('error' as const) : ('quiet' as const),
				id: ItemId.make(`${scope}:${row.unit}`),
				kind: 'service',
				name: row.unit,
				next: Option.flatten(HashMap.get(read.scheduled, row.unit)),
				owned: Option.liftPredicate(true, () => HashSet.has(owned, row.unit)),
				packaged: Option.map(read.about, () => HashSet.has(packaged, row.unit)),
				running:
					row.active === 'activating' ||
					row.active === 'deactivating' ||
					(row.active === 'active' && row.sub === 'running'),
				scheduled: pipe(read.scheduled, HashMap.get(row.unit), Option.map(Function.constTrue)),
				scope: Option.some(scope),
				started: pipe(
					starts,
					Record.get(row.unit),
					Option.filter(() => row.active === 'active')
				),
				state: row.active === 'active' || row.active === row.sub ? row.sub : `${row.active} · ${row.sub}`,
				url: Option.none()
			})
		),
		unreadable: read.listed.unreadable
	} satisfies Read<InventoryItem>
})
