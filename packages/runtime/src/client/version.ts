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

// Brings the app to its server's version, or asks it again where that is not possible now: a page loads anew, a phone restarts into the download or opens TestFlight. What failed says so by offering Update again.
export class UpdateApp extends Command.Service<UpdateApp>()('Shell/UpdateApp', {args: {}}) {}

// What follows an answer that could not be read. Only the server's release tells a mismatch from a fault, so nothing is said of one until it is known, and one that never comes changes nothing.
export const watchVersion = Effect.fnUntraced(function* (
	standing: Effect.Effect<Option.Option<Standing>>,
	registry: AtomRegistry.AtomRegistry,
	matched: () => void
) {
	const mismatchAtom = Atom.keepAlive(Atom.make(Option.none<Mismatch>()))
	// Every read of a page fails at once, and asks once.
	const [asked, forget] = yield* standing.pipe(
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
			return answer
		}),
		Effect.cachedInvalidateWithTTL('1 second')
	)
	return {
		// Whether the app and its server are known to differ, as far as the server can say now.
		ask: Effect.map(asked, () => Option.isSome(registry.get(mismatchAtom))),
		mismatch: mismatchAtom,
		// One already known may be over, as after the server restarted or a read succeeded.
		recheck: Effect.suspend(() =>
			Option.isSome(registry.get(mismatchAtom)) ? Effect.asVoid(Effect.andThen(forget, asked)) : Effect.void
		),
		// Updates only while the server says so: with nobody to load from, a page would lose what it still shows.
		updateBy: <E, R>(update: Effect.Effect<void, E, R>, otherwise: () => void) =>
			forget.pipe(
				Effect.andThen(asked),
				Effect.flatMap(answer => (Option.contains(answer, 'Ready') ? update : Effect.sync(otherwise)))
			)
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
