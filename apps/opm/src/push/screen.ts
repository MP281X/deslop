import {Cause, Effect, Filter, Function, Option, Stream, pipe} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'

import {isDropped} from '@deslop/runtime/client/live-stream'
import {observePushTokens} from '@deslop/runtime/client/push'

import {ChapterTokens, OpmReads} from '#reads'

// Tells the server each token this iPhone reports, for as long as someone is signed in.
export const registerChapters = Stream.unwrap(
	Effect.gen(function* () {
		const reads = yield* OpmReads
		const tokens = yield* ChapterTokens
		const recovered = pipe(
			Atom.toStream(reads.account),
			Stream.filterMap(Filter.fromPredicateOption(AsyncResult.value)),
			// Foreground rechecks Auth. An outage keeps the same account, not a new approval.
			Stream.changesWith((previous, current) => previous === current),
			Stream.drop(1),
			Stream.merge(
				pipe(
					Atom.toStream(reads.liveChaptersAtom),
					Stream.filterMap(
						Filter.fromPredicateOption(result => {
							if (AsyncResult.isSuccess(result)) return Option.some(true)
							if (AsyncResult.isFailure(result) && Option.exists(Cause.findErrorOption(result.cause), isDropped)) {
								return Option.some(false)
							}
							return Option.none()
						})
					),
					Stream.changes,
					Stream.drop(1),
					Stream.filter(Function.identity)
				)
			),
			Stream.as(undefined)
		)
		return pipe(
			Atom.toStream(reads.signedInAtom),
			Stream.changes,
			Stream.switchMap(
				Option.match({
					onNone: () => Stream.empty,
					onSome: generation =>
						observePushTokens(tokens, recovered, (token, event) => reads.registerToken(token, event.bundle, generation))
				})
			),
			Stream.drain
		)
	})
)
