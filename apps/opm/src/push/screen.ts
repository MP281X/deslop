import {Effect, Option, Predicate, Stream} from 'effect'

import {Router} from 'effect/ui'

import {observeSignedInTokens} from '@deslop/runtime/client/push'

import {ChapterTokens, OpmReads} from '#reads'

import {OpmRoute, targetOf} from '#library/screen.ts'

// Registration follows the signed-in generation. Only a tap navigates, including on cold launch.
export const registerChapters = Stream.unwrap(
	Effect.gen(function* () {
		const phone = Option.getOrUndefined(yield* Effect.serviceOption(ChapterTokens))
		if (Predicate.isUndefined(phone)) return Stream.empty
		const reads = yield* OpmReads
		const router = yield* Router.Router
		return Stream.drain(
			Stream.merge(
				observeSignedInTokens(reads.signedInAtom, reads.liveChaptersAtom, phone.tokens, (token, event, generation) =>
					reads.registerToken(token, event.bundle, generation)
				),
				Stream.mapEffect(phone.taps, chapter => {
					const route = OpmRoute.Library({
						params: {},
						search: {chapter: Option.some(chapter.number), series: Option.some(chapter.series)}
					})

					return Option.exists(OpmRoute.parse(router.location().url), current =>
						Predicate.isNotUndefined(targetOf(current))
					)
						? router.replace(route)
						: router.push(route)
				})
			)
		)
	})
)
