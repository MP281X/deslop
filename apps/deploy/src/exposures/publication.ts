import {HashSet, Array, Effect, Option, Record, Ref, Struct, Tuple, pipe} from 'effect'

import type {Exposure} from './contract.ts'
import {exposureUrl} from './policy.ts'
import type {Listener} from './policy.ts'

import {InventoryItem, ItemId} from '#inventory/contract.ts'
import type {ExposureName} from '#inventory/contract.ts'
import type {DeployError} from '#machine/contract.ts'
import type {Proxies} from '#proxies/server.ts'

export function exposureItems(
	current: readonly Exposure[],
	failing: Readonly<Record<ExposureName, string>>,
	failure: Option.Option<string>
) {
	return Array.map(current, row => {
		const problem = Option.orElse(failure, () => Record.get(failing, row.name))
		return InventoryItem.make({
			detail: `127.0.0.1:${row.port}`,
			failure: Option.map(problem, reason => ({at: Option.none(), reason})),
			health: Option.isSome(problem) ? ('warning' as const) : ('quiet' as const),
			id: ItemId.make(`exposure:${row.name}`),
			kind: 'exposure',
			name: row.name,
			port: Option.some(row.port),
			state: row.state === 'removing' ? 'removing' : 'configured; check backend',
			url: Option.some(exposureUrl(row))
		})
	})
}

// `seen` is what the port showed. A port nobody listens on or that did not tell is how an app that starts or is busy looks, and passes by itself.
export function decision(row: Exposure, held: Option.Option<string>, seen: Listener['_tag'] = 'Found') {
	return {held, publish: row.state === 'active' && Option.isNone(held), row, seen}
}

// Caddy loads the rows to publish when they differ from what it last loaded, and again after any failed load; a removal's row goes only after a load that succeeded.
export const reconcileCaddy = Effect.fn('Publication.reconcileCaddy')(function* (
	proxies: Proxies['Service'],
	loaded: Ref.Ref<Option.Option<readonly Exposure[]>>,
	deleting: (name: ExposureName) => Effect.Effect<void, DeployError>,
	rows: readonly ReturnType<typeof decision>[]
) {
	const previous = yield* Ref.get(loaded)
	const unreadable = Array.filter(rows, entry => entry.seen === 'Unavailable')
	const failure = yield* pipe(
		Effect.gen(function* () {
			// A site whose port cannot be read stays as Caddy has it, so it neither goes down nor holds back the others.
			const prior = HashSet.fromIterable(
				Array.map(
					yield* Option.match(previous, {
						onNone: () =>
							Array.isReadonlyArrayEmpty(unreadable)
								? Effect.succeed(Array.empty<Exposure>())
								: proxies.served(Array.map(unreadable, Struct.get('row'))),
						onSome: Effect.succeed
					}),
					Struct.get('name')
				)
			)
			const sites = pipe(
				rows,
				Array.filter(entry => entry.publish || (entry.seen === 'Unavailable' && HashSet.has(prior, entry.row.name))),
				Array.map(Struct.get('row'))
			)
			if (
				Option.match(previous, {
					onNone: () => Array.isReadonlyArrayEmpty(rows),
					onSome: last =>
						Array.makeEquivalence<Exposure>((a, b) => a.hostname === b.hostname && a.port === b.port)(last, sites)
				})
			) {
				return
			}
			yield* proxies.apply(sites).pipe(
				Effect.andThen(Ref.set(loaded, Option.some(sites))),
				Effect.onError(() => Ref.set(loaded, Option.none()))
			)
		}),
		Effect.flip,
		Effect.option
	)
	if (Option.isNone(failure)) {
		yield* pipe(
			rows,
			Array.filter(entry => entry.row.state === 'removing'),
			Effect.forEach(entry => deleting(entry.row.name), {concurrency: 1, discard: true})
		)
	}
	// After a failed load Caddy still holds what it last loaded, so a held row's reason also says its withdrawal has not reached Caddy.
	if (Option.isNone(failure)) return Record.empty<ExposureName, string>()
	const problem = failure.value.message
	return Record.fromIterableWith(rows, entry =>
		Tuple.make(
			entry.row.name,
			Option.match(entry.held, {
				onNone: () => problem,
				onSome: reason => `${reason}. Caddy has not loaded this yet: ${problem}`
			})
		)
	)
})
