import {Array, DateTime, Effect, Function, HashMap, HashSet, Number, Option, Record, Schema, Struct, pipe} from 'effect'

import {ChildProcessSpawner} from 'effect/process'

import {executeProcess} from '@deslop/runtime/server/process'

import {InventoryItem, ItemId, Timer, UnitId} from './contract.ts'
import type {ServiceScope} from './contract.ts'
import {appUnitName, jobUnit, ownedUnits, packagedUnits, readRows, unitFailures, unitStarts} from './parse.ts'
import type {Read} from './parse.ts'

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

// A row of `systemctl list-units --output=json`.
class Unit extends Schema.Class<Unit, {readonly brand: unique symbol}>('deploy/Unit')({
	active: Schema.String,
	sub: Schema.String,
	unit: UnitId
}) {}

// The units of these names that are owned apps.
export function appDetails(command: Command, names: readonly UnitId[]) {
	return command(
		'systemctl',
		['--user', 'show', '--all', '--property=Id,LoadState,Slice,TriggeredBy,Type', '--', ...names],
		{timeout: '3 seconds'}
	).pipe(
		Effect.map(ownedUnits),
		Effect.flatMap(report => {
			if (Array.every(names, name => HashSet.has(report.checked, name))) return Effect.succeed(report.owned)
			return DeployError.make({message: 'App ownership could not be read'})
		})
	)
}

export const TimerMicros = Schema.Finite.check(Schema.isBetween({maximum: Number.decrement(2 ** 53), minimum: 1}))

export const units = Effect.fn('Sources.units')(function* (command: Command, scope: ServiceScope) {
	const scopeFlags = scope === 'system' ? Array.empty<string>() : ['--user']
	yield* Effect.annotateCurrentSpan({scope})
	// Each systemctl call costs a few hundred milliseconds, so the timers and units are read side by side.
	const listed = yield* Effect.all(
		{
			// Only a known next start participates in ordering; a malformed timer cannot hide a different timer's valid target.
			scheduled: command('systemctl', [...scopeFlags, 'list-timers', '--all', '--output=json', '--no-pager']).pipe(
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
			),
			units: Effect.flatMap(
				command('systemctl', [...scopeFlags, 'list-units', '--all', '--type=service', '--output=json', '--no-pager']),
				Effect.fnUntraced(function* (text) {
					const listing = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.Unknown)))(text)
					return yield* Effect.fromResult(readRows(Array.map(listing, row => Schema.decodeUnknownResult(Unit)(row))))
				})
			)
		},
		{concurrency: 'unbounded'}
	)
	yield* Effect.annotateCurrentSpan('count', listed.units.rows.length)
	// A unit waiting out its restart after a crash says why it stopped, as a failed one does.
	const failed = pipe(
		listed.units.rows,
		Array.filter(row => row.active === 'failed' || row.sub === 'auto-restart'),
		Array.map(Struct.get('unit'))
	)
	const names = pipe(
		listed.units.rows,
		Array.map(Struct.get('unit')),
		Array.filter(name => scope === 'user' && appUnitName(name) && !HashMap.has(listed.scheduled, name))
	)
	const metadata = yield* Effect.all(
		{
			// A diagnostic failure doesn't make an otherwise readable service disappear.
			failures: Array.match(failed, {
				onEmpty: () => Effect.succeed(unitFailures('')),
				onNonEmpty: Effect.fnUntraced(function* (failedNames) {
					return yield* command(
						'systemctl',
						[
							...scopeFlags,
							'show',
							'-p',
							'Id,ActiveState,SubState,Result,ExecMainCode,ExecMainStatus,StateChangeTimestamp',
							'--timestamp=unix',
							'--',
							...failedNames
						],
						{timeout: '3 seconds'}
					).pipe(
						Effect.option,
						Effect.map(reason => unitFailures(Option.getOrElse(reason, Function.constant(''))))
					)
				})
			}),
			// Where each unit file came from and when its current run began; unread, every unit counts as the user's own and no start is known.
			files: Effect.option(
				Effect.map(
					command(
						'systemctl',
						[
							...scopeFlags,
							'show',
							'--property=Id,FragmentPath,ActiveEnterTimestamp',
							'--timestamp=unix',
							'--',
							...Array.map(listed.units.rows, Struct.get('unit'))
						],
						{timeout: '3 seconds'}
					),
					text => ({packaged: packagedUnits(text), starts: unitStarts(text)})
				)
			),
			owned: Array.match(names, {
				onEmpty: () => Effect.succeed(HashSet.empty<UnitId>()),
				onNonEmpty: listedNames => appDetails(command, listedNames)
			})
		},
		{concurrency: 'unbounded'}
	)
	return {
		rows: Array.map(listed.units.rows, row =>
			InventoryItem.make({
				active: row.active === 'active',
				failure: Record.get(metadata.failures, row.unit),
				// A unit waiting out its restart after a crash is in trouble, not stopped: it stays listed between its runs.
				health: row.active === 'failed' || row.sub === 'auto-restart' ? ('error' as const) : ('quiet' as const),
				id: ItemId.make(`${scope}:${row.unit}`),
				kind: 'service',
				name: row.unit,
				next: Option.flatten(HashMap.get(listed.scheduled, row.unit)),
				owned: Option.liftPredicate(true, () => HashSet.has(metadata.owned, row.unit)),
				packaged: Option.map(metadata.files, files => HashSet.has(files.packaged, row.unit)),
				running:
					row.active === 'activating' ||
					row.active === 'deactivating' ||
					(row.active === 'active' && row.sub === 'running'),
				scheduled: pipe(listed.scheduled, HashMap.get(row.unit), Option.map(Function.constTrue)),
				scope: Option.some(scope),
				started: pipe(
					metadata.files,
					Option.filter(() => row.active === 'active'),
					Option.flatMap(files => Record.get(files.starts, row.unit))
				),
				state: row.active === 'active' || row.active === row.sub ? row.sub : `${row.active} · ${row.sub}`,
				url: Option.none()
			})
		),
		unreadable: listed.units.unreadable
	} satisfies Read<InventoryItem>
})
