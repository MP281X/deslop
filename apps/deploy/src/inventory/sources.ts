import {
	Array,
	DateTime,
	Effect,
	HashSet,
	Number,
	Option,
	Order,
	Record,
	Ref,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {ChildProcessSpawner} from 'effect/process'

import {executeProcess} from '@deslop/runtime/server/process'

import {InventoryItem, ItemId, Timer} from './contract.ts'
import type {ServiceScope} from './contract.ts'
import {appOf, failureOf, momentOf, readRows, unitProperties} from './parse.ts'
import type {Properties, Read} from './parse.ts'
import {isRequestedStop} from './runs.ts'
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
	unit: Schema.String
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

// A unit waiting out its restart after a crash is in trouble, as a failed one is, unless it stopped on request.
function isFailing(row: Unit) {
	return row.active === 'failed' || row.sub === 'auto-restart'
}

function isRequestedUnitStop(unit: Properties) {
	return isRequestedStop(Option.fromUndefinedOr(unit['Result']), Number.parse(unit['ExecMainStatus'] ?? ''), {
		stopped: false
	})
}

const JsonRows = Schema.fromJsonString(Schema.Array(Schema.Unknown))

// The services of a scope; `failed` remembers which of the system's ever were, since one that comes and goes is asked when it came back.
export const units = Effect.fn('Sources.units')(function* (
	command: Command,
	scope: ServiceScope,
	failed: Ref.Ref<HashSet.HashSet<string>>
) {
	yield* Effect.annotateCurrentSpan({scope})
	function systemctl(args: readonly string[], options: Parameters<Command>[2] = {}) {
		return command('systemctl', [...(scope === 'system' ? [] : ['--user']), ...args], options)
	}
	function show(names: readonly string[], options: Parameters<Command>[2] = {}) {
		return Effect.map(
			systemctl(['show', '--all', `--property=${PROPERTIES}`, '--timestamp=unix', '--', ...names], options),
			unitProperties
		)
	}
	// When each service a timer starts runs next, its earliest: a malformed timer cannot hide another's.
	const timers = systemctl(['list-timers', '--all', '--output=json', '--no-pager']).pipe(
		Effect.flatMap(Schema.decodeUnknownEffect(JsonRows)),
		Effect.map(Array.filterMap(row => Schema.decodeUnknownResult(Timer)(row))),
		Effect.map(
			Array.map(timer =>
				Tuple.make(
					timer.activates,
					pipe(
						timer.next,
						Option.flatMap(Schema.decodeUnknownOption(TimerMicros)),
						Option.map(micros => DateTime.makeUnsafe(Math.floor(micros / 1000)))
					)
				)
			)
		),
		// The record keeps the last of a service's timers.
		Effect.map(Array.sortWith(timer => timer[1], Option.makeOrder(Order.flip(DateTime.Order)))),
		Effect.map(Record.fromEntries)
	)
	// The user's services are few: one answer names them all and says everything of them, at one moment.
	const user = Effect.gen(function* () {
		const read = yield* Effect.all({about: show(['*.service']), scheduled: timers}, {concurrency: 'unbounded'})
		const listed = yield* readUnits(
			Array.map(read.about, unit => ({active: unit['ActiveState'], sub: unit['SubState'], unit: unit['Id']}))
		)
		return {...read, listed}
	})
	// The system's are many and slow to ask about, and only one that failed since Deploy started, or is always listed, is ever shown.
	const system = Effect.gen(function* () {
		const listed = yield* systemctl(['list-units', '--all', '--type=service', '--output=json', '--no-pager']).pipe(
			Effect.flatMap(Schema.decodeUnknownEffect(JsonRows)),
			Effect.flatMap(readUnits)
		)
		const names = yield* pipe(
			listed.rows,
			Array.filter(row => isFailing(row) || alwaysListed(row.unit)),
			Array.map(Struct.get('unit')),
			shown => Ref.updateAndGet(failed, HashSet.union(HashSet.fromIterable(shown))),
			Effect.map(Array.fromIterable)
		)
		if (Array.isArrayEmpty(names)) return {about: [], listed, scheduled: {}}
		// Unread, no service disappears: it has no start and no reason.
		const read = yield* Effect.all(
			{about: Effect.option(show(names, {timeout: '3 seconds'})), scheduled: timers},
			{concurrency: 'unbounded'}
		)
		return {...read, about: Option.getOrElse(read.about, Array.empty<Properties>), listed}
	})
	const read = yield* scope === 'user' ? user : system
	yield* Effect.annotateCurrentSpan('count', read.listed.rows.length)
	const about = Record.fromIterableBy(read.about, unit => unit['Id'] ?? '')
	return {
		rows: Array.map(read.listed.rows, row => {
			const unit = about[row.unit] ?? {}
			const next = Record.get<string, Option.Option<DateTime.Utc>>(read.scheduled, row.unit)
			const active = row.active === 'active'
			const failing = isFailing(row) && !isRequestedUnitStop(unit)
			return InventoryItem.make({
				active,
				app: Option.filter(appOf(unit), () => scope === 'user'),
				// A unit waiting out its restart after a crash is in trouble, not stopped: it stays listed between its runs.
				failed: failing,
				// The system's units are described after they were listed: one that failed in between says so at the next look.
				failure: Option.filter(failureOf(unit), () => failing),
				id: ItemId.make(`${scope}:${row.unit}`),
				kind: 'service',
				name: row.unit,
				next: Option.flatten(next),
				packaged: scope === 'system' || String.startsWith(unit['FragmentPath'] ?? '', '/usr/'),
				running: (active && row.sub === 'running') || Array.contains(['activating', 'deactivating'], row.active),
				scheduled: Option.isSome(next),
				started: Option.filter(momentOf(unit['ActiveEnterTimestamp'] ?? ''), () => active),
				state: active || row.active === row.sub ? row.sub : `${row.active} · ${row.sub}`
			})
		}),
		// Nothing is failing, which can be forgiven without a word, or on its way to another state.
		settled:
			read.listed.unreadable === 0 &&
			Array.every(read.listed.rows, row => row.active === 'active' || row.active === 'inactive'),
		unreadable: read.listed.unreadable
	} satisfies Read<InventoryItem>
})
