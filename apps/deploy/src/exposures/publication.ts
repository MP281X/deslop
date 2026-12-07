import {HashSet, Array, Effect, Function, Option, Record, Ref, Result, pipe} from 'effect'

import type {Exposure} from './contract.ts'
import {ownsMapping, servesPort} from './policy.ts'

import type {ExposureName} from '#inventory/contract.ts'
import {DeployError} from '#machine/contract.ts'
import type {Proxies} from '#proxies/server.ts'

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
				Effect.tapError(() => Ref.set(loaded, Option.none())),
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

// Tailscale Serve maps each tailnet row to publish and drops Deploy's own mapping of the rest; a mapping changed outside Deploy is left alone. The status is read right before each row's command and the CLI has no conditional removal, so a change landing during that one command can still be overwritten.
export const reconcileTailnet = Effect.fn('Publication.reconcileTailnet')(function* (
	proxies: Proxies['Service'],
	deleting: (name: ExposureName) => Effect.Effect<void, DeployError>,
	rows: readonly ReturnType<typeof decision>[]
) {
	if (!Array.isReadonlyArrayNonEmpty(rows)) return Record.empty<ExposureName, string>()

	return Record.fromIterableWith(
		Array.getSomes(
			Array.zipWith(
				rows,
				yield* Effect.forEach(
					rows,
					Effect.fnUntraced(function* (entry) {
						const current = yield* proxies.serveStatus
						const present = servesPort(current, entry.row.port)
						if (entry.publish && present && !ownsMapping(current, entry.row)) {
							return yield* DeployError.make({
								cause: Option.none(),
								message: 'This Tailscale mapping was changed outside Deploy, so Deploy leaves it alone'
							})
						}
						if (entry.publish && !present) {
							yield* proxies.serve(entry.row.port)
							if (!ownsMapping(yield* proxies.serveStatus, entry.row)) {
								return yield* DeployError.make({
									cause: Option.none(),
									message: 'Tailscale configured a different hostname or target'
								})
							}
						}
						if (!entry.publish && present && ownsMapping(current, entry.row)) yield* proxies.unserve(entry.row.port)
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
