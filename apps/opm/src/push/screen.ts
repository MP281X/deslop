import {Effect, Function, Option, Stream} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'
import {Router} from 'effect/ui'

import {observePushTokens} from '@deslop/runtime/client/push'

import {ChapterTokens, OpmReads} from '#reads'

import {OpmRoute, targetOf} from '#library/screen.ts'

// Registration follows the signed-in generation. Only a tap navigates, including on cold launch.
export const registerChapters = Stream.unwrap(
	Effect.gen(function* () {
		const phone = Option.getOrUndefined(yield* Effect.serviceOption(ChapterTokens))
		if (phone === undefined) return Stream.empty
		const reads = yield* OpmReads
		const router = yield* Router.Router
		const recovered = Atom.toStream(reads.liveChaptersAtom).pipe(
			Stream.map(AsyncResult.isSuccess),
			Stream.changes,
			Stream.filter(Function.identity),
			Stream.as(undefined)
		)
		return Atom.toStream(reads.signedInAtom).pipe(
			Stream.changes,
			Stream.switchMap(
				Option.match({
					onNone: () => Stream.empty,
					onSome: generation =>
						observePushTokens(phone.tokens, recovered, (token, event) =>
							reads.registerToken(token, event.bundle, generation)
						)
				})
			),
			Stream.merge(
				Stream.mapEffect(phone.taps, chapter => {
					const route = OpmRoute.Library({
						params: {},
						search: {chapter: Option.some(chapter.number), series: Option.some(chapter.series)}
					})

					return Option.exists(OpmRoute.parse(router.location().url), current => targetOf(current) !== undefined)
						? router.replace(route)
						: router.push(route)
				})
			),
			Stream.drain
		)
	})
)
