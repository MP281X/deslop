import {Router} from '@effect/ui'

import {Array, Effect, Layer, Option, Predicate, Queue, Schema, Stream, pipe} from 'effect'
import type {Cause} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'

class SpotlightError extends Schema.TaggedError<SpotlightError>()('SpotlightError', {cause: Schema.Defect()}) {}

export type SearchItem = {readonly id: string; readonly title: string}
declare const expo: {
	readonly modules: {
		readonly DeslopComponents: {
			addListener: (event: 'searchSelection', listener: (item: {path: string}) => void) => {remove: () => void}
			indexItems: (items: readonly SearchItem[]) => PromiseLike<void>
		}
	}
}

const searchSelection = Stream.callback<string>(queue =>
	Effect.acquireRelease(
		Effect.sync(() =>
			expo.modules.DeslopComponents.addListener('searchSelection', item => {
				Queue.offerUnsafe(queue, item.path)
			})
		),
		listener => Effect.sync(() => listener.remove())
	)
)

export function spotlight<A, E, R, S>(
	routes: Router.Routes,
	session: Effect.Effect<
		{account: Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>; signingOut: Atom.Atom<boolean>},
		never,
		S
	>,
	refused: (cause: Cause.Cause<unknown>) => boolean,
	source: Effect.Effect<
		(get: Atom.AtomContext) => AsyncResult.AsyncResult<A, E> | typeof Schema.Undefined.Type,
		never,
		R
	>,
	items: (value: A) => readonly SearchItem[]
) {
	return Layer.effectDiscard(
		Effect.gen(function* () {
			const router = yield* Router.Router
			yield* pipe(
				searchSelection,
				Stream.runForEach(path =>
					Option.match(routes.parse(path), {onNone: () => Effect.void, onSome: route => router.replace(route)})
				),
				Effect.forkScoped
			)
			const read = yield* source
			const auth = yield* session
			yield* pipe(
				Atom.readable(get => {
					const account = get(auth.account)
					if (get(auth.signingOut) || (AsyncResult.isFailure(account) && refused(account.cause))) {
						return Array.empty<SearchItem>()
					}
					if (!AsyncResult.isSuccess(account)) return undefined
					const result = read(get)
					if (result === undefined) return undefined
					if (AsyncResult.isFailure(result) && refused(result.cause)) return Array.empty<SearchItem>()
					if (AsyncResult.isSuccess(result)) return items(result.value)
					return undefined
				}),
				Atom.toStream,
				Stream.filter(Predicate.isNotUndefined),
				Stream.runForEach(rows =>
					Effect.ignore(
						Effect.tryPromise({
							catch: cause => SpotlightError.make({cause}),
							try: () => expo.modules.DeslopComponents.indexItems(rows)
						}),
						{log: 'Warn', message: 'Spotlight did not update its local index'}
					)
				),
				Effect.forkScoped
			)
		})
	)
}
