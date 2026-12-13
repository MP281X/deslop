import {HashSet, Array, Effect, Function, Option, Record, Ref, Result, pipe} from 'effect'

import type {Exposure} from './contract.ts'
import {exposureUrl, ownsMapping, servesPort} from './policy.ts'

import {InventoryItem, ItemId} from '#inventory/contract.ts'
import type {ExposureName} from '#inventory/contract.ts'
import {DeployError} from '#machine/contract.ts'
import type {Proxies} from '#proxies/server.ts'

export function exposureItems(
	current: readonly Exposure[],
	failing: Readonly<Record<ExposureName, string>>,
	failure: Option.Option<string>
) {
	return Array.map(current, row => {
		const problem = Option.orElse(failure, () => Record.get(failing, row.name))
		return InventoryItem.make({
			detail: `${row.kind} → 127.0.0.1:${row.port}`,
			failure: Option.map(problem, reason => ({at: Option.none(), reason})),
			health: Option.isSome(problem) ? ('warning' as const) : ('quiet' as const),
			id: ItemId.make(`exposure:${row.name}`),
			kind: 'exposure',
			name: row.name,
			owned: Option.some(true),
			port: Option.some(row.port),
			publicAccess: Option.some(row.kind === 'public'),
			state: row.state === 'removing' ? 'removing' : 'configured; check backend',
			url: Option.some(exposureUrl(row))
		})
	})
}

export function decision(row: Exposure, held: Option.Option<string>, options: {readonly unreadable: boolean}) {
	return {held, publish: row.state === 'active' && Option.isNone(held), row, unreadable: options.unreadable}
}

// Caddy loads the public rows to publish when they differ from what it last loaded, and again after any failed load; a removal's row goes only after a load that succeeded.
export const reconcileCaddy = Effect.fn('Publication.reconcileCaddy')(function* (
	proxies: Proxies['Service'],
	loaded: Ref.Ref<Option.Option<readonly Exposure[]>>,
	deleting: (name: ExposureName) => Effect.Effect<void, DeployError>,
	rows: readonly ReturnType<typeof decision>[]
) {
	const previous = yield* Ref.get(loaded)
	// Without a known complete configuration, a partial replacement could take a live site down.
	if (Option.isNone(previous) && Array.some(rows, entry => entry.unreadable)) {
		return Record.fromIterableWith(
			rows,
			entry =>
				[
					entry.row.name,
					Option.getOrElse(entry.held, Function.constant('Caddy is unchanged until listener ownership can be read'))
				] as const
		)
	}
	const priorNames = pipe(
		previous,
		Option.getOrElse(Array.empty<Exposure>),
		Array.map(row => row.name),
		HashSet.fromIterable
	)
	const sites = pipe(
		rows,
		Array.filter(entry => entry.publish || (entry.unreadable && HashSet.has(priorNames, entry.row.name))),
		Array.map(entry => entry.row)
	)
	const failure = yield* Option.match(previous, {
		onNone: () => Array.isReadonlyArrayNonEmpty(rows),
		onSome: last =>
			!Array.makeEquivalence<Exposure>((a, b) => a.hostname === b.hostname && a.port === b.port)(last, sites)
	})
		? proxies.apply(sites).pipe(
				Effect.andThen(Ref.set(loaded, Option.some(sites))),
				Effect.onError(() => Ref.set(loaded, Option.none())),
				Effect.flip,
				Effect.option
			)
		: Effect.succeedNone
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
	return Record.fromIterableWith(
		rows,
		entry =>
			[
				entry.row.name,
				Option.match(entry.held, {
					onNone: () => problem,
					onSome: reason => `${reason}. Caddy has not loaded this yet: ${problem}`
				})
			] as const
	)
})

// Invalidate after every Serve command, including a failed one that may have landed.
export const reconcileTailnet = Effect.fn('Publication.reconcileTailnet')(function* (
	proxies: Proxies['Service'],
	deleting: (name: ExposureName) => Effect.Effect<void, DeployError>,
	rows: readonly ReturnType<typeof decision>[]
) {
	if (!Array.isReadonlyArrayNonEmpty(rows)) return Record.empty<ExposureName, string>()

	const [status, invalidate] = yield* Effect.cachedInvalidateWithTTL(proxies.serveStatus, '1 second')
	return Record.fromIterableWith(
		Array.getSomes(
			Array.zipWith(
				rows,
				yield* Effect.forEach(
					rows,
					Effect.fnUntraced(function* (entry) {
						const current = yield* status
						const present = servesPort(current, entry.row.port)
						const funnel = Option.exists(
							current.AllowFunnel,
							grants => grants[`${entry.row.hostname}:${entry.row.port}`] === true
						)
						if (entry.publish && (funnel || (present && !ownsMapping(current, entry.row)))) {
							return yield* DeployError.make({
								cause: Option.none(),
								message: 'This Tailscale mapping was changed outside Deploy, so Deploy leaves it alone'
							})
						}
						if (entry.publish && !present) {
							yield* Effect.ensuring(proxies.serve(entry.row.port), invalidate)
							if (!ownsMapping(yield* status, entry.row)) {
								return yield* DeployError.make({
									cause: Option.none(),
									message: 'Tailscale configured a different hostname or target'
								})
							}
						}
						if (!entry.publish && present && ownsMapping(current, entry.row)) {
							yield* Effect.ensuring(proxies.unserve(entry.row.port), invalidate)
							if (ownsMapping(yield* status, entry.row)) {
								return yield* DeployError.make({cause: Option.none(), message: 'Tailscale still serves this mapping'})
							}
						}
						if (entry.row.state === 'removing') yield* deleting(entry.row.name)
					}, Effect.result),
					{concurrency: 1}
				),
				(entry, outcome) => Option.map(Result.getFailure(outcome), cause => [entry.row.name, cause.message] as const)
			)
		),
		Function.identity
	)
})
