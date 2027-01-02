import {Array, Effect, Equal, Number, Option, Schema, Struct, pipe} from 'effect'

import {Atom} from 'effect/reactivity'
import type {AtomRegistry} from 'effect/reactivity'
import {Command} from 'effect/ui'

import {VERSION_MISMATCH} from '@deslop/components/format'
import {Act} from '@deslop/components/panes'

// How this app stands to the release its server runs: the same one, another that Update can have now, or one that is on its way, either the server's own or a build TestFlight does not have yet.
export type Standing = typeof Standing.Type
export const Standing = Schema.Literals(['Coming', 'Ready', 'Same'])

// The app and its server are different versions, and something one of them said could not be read. `progress` is of an update under way, from 0 to 1.
export class Mismatch extends Schema.Class<Mismatch, {readonly brand: unique symbol}>(
	'@deslop/runtime/client/Mismatch'
)({progress: Schema.Option(Schema.Finite), standing: Schema.Literals(['Coming', 'Ready'])}) {}

// Brings the app to its server's version: a page loads anew, a phone restarts into the download or opens TestFlight. What failed says so by offering Update again.
export class UpdateApp extends Command.Service<UpdateApp>()('Shell/UpdateApp', {args: {}}) {}

// What follows an answer that could not be read. Only the server's release tells a mismatch from a fault, so nothing is said of one until it is known, and one that never comes changes nothing.
export const watchVersion = Effect.fnUntraced(function* (
	standing: Effect.Effect<Option.Option<Standing>>,
	registry: AtomRegistry.AtomRegistry,
	matched: () => void
) {
	const mismatchAtom = Atom.keepAlive(Atom.make(Option.none<Mismatch>()))
	// Every read of a page fails at once, and asks once.
	const ask = yield* standing.pipe(
		Effect.map(answer => {
			const before = registry.get(mismatchAtom)
			const after = Option.match(answer, {
				onNone: () => before,
				onSome: now =>
					now === 'Same'
						? Option.none()
						: Option.some(Mismatch.make({progress: Option.flatMap(before, Struct.get('progress')), standing: now}))
			})
			if (!Equal.equals(before, after)) registry.set(mismatchAtom, after)
			if (Option.isSome(before) && Option.isNone(after)) matched()
			return Option.isSome(after)
		}),
		Effect.cachedWithTTL('1 second')
	)
	return {
		// Whether the app and its server are known to differ, as far as the server can say now.
		ask,
		mismatch: mismatchAtom,
		// One already known may be over, as after the server restarted.
		recheck: Effect.suspend(() => (Option.isSome(registry.get(mismatchAtom)) ? Effect.asVoid(ask) : Effect.void))
	}
})

// What a page says of it, and its one action.
export function mismatchSaid(mismatch: Mismatch) {
	const cause = Option.liftPredicate('The update is on its way.', () => mismatch.standing === 'Coming')
	return {
		act: pipe(
			mismatch.progress,
			Option.map(progress =>
				Act.make({busy: true, label: `Updating ${Number.round(progress * 100, 0)}%`, symbol: 'arrow.clockwise'})
			),
			Option.orElse(() =>
				Option.liftPredicate(
					Act.make({busy: false, label: 'Update', symbol: 'arrow.clockwise'}),
					() => mismatch.standing === 'Ready'
				)
			)
		),
		cause,
		text: Array.join([VERSION_MISMATCH, ...Option.toArray(cause)], '. ')
	}
}
