import {Effect, Option, Ref, Schedule, Struct} from 'effect'

import {DeployError} from '#machine/contract.ts'

// Listens to a source that tells of its own changes for as long as Deploy runs, opening it again whenever it ends, and answers how often it told of one; none while nobody listens. `open` tells of one as soon as it listens, for what it may have missed, so the count only grows and never stands for two moments.
export const listenedTo = Effect.fnUntraced(function* <E, R>(
	source: string,
	open: (tell: (changes: number) => Effect.Effect<void>) => Effect.Effect<void, E, R>
) {
	const told = yield* Ref.make({count: 0, listening: false})
	yield* open(changes => Ref.update(told, before => ({count: before.count + changes, listening: true}))).pipe(
		Effect.andThen(Effect.fail(DeployError.make({message: `${source} ended`}))),
		Effect.onError(() => Ref.update(told, Struct.assign({listening: false}))),
		Effect.tapError(cause => Effect.logDebug(`${source} is asked each time until it is listened to again`, cause)),
		// oxlint-disable-next-line @deslop/lint/retry-policy -- Deploy listens for as long as it runs, and asks meanwhile, which says what fails.
		Effect.retry(Schedule.spaced('30 seconds')),
		Effect.forkScoped
	)
	return {heard: Effect.map(Ref.get(told), now => Option.liftPredicate(now.count, () => now.listening))}
})
