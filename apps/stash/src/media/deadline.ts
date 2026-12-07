import {Config, DateTime, Duration, Effect, Exit, Option, pipe} from 'effect'

import {MediaError} from './contract.ts'
import type {MediaBudget} from './contract.ts'

// Keep tool diagnostics on the existing media operation, not on the timing stages.
export function timeStills(name: string) {
	return <A, E, R>(effect: Effect.Effect<A, E, R>) =>
		effect.pipe(
			Effect.exit,
			Effect.tap(exit => {
				if (Exit.isFailure(exit)) return Effect.annotateCurrentSpan('outcome', 'failed')
				return Effect.annotateCurrentSpan('outcome', 'complete')
			}),
			Effect.withSpan(name),
			Effect.flatten
		)
}

// Every media call of a note stops at the note's deadline, however its tools and requests divide the time.
export function withinDeadline(budget: MediaBudget) {
	return <A, R>(effect: Effect.Effect<A, MediaError, R>) =>
		Effect.flatMap(DateTime.now, now =>
			Effect.timeoutOrElse(effect, {
				duration: pipe(now, DateTime.distance(budget.deadline), Duration.max(Duration.zero)),
				orElse: () =>
					Effect.fail(
						MediaError.make({
							cause: Option.none(),
							message: "The note's media work ran past its hour.",
							reason: Option.some('Budget')
						})
					)
			})
		)
}

// When set, every read of a source exits through this proxy, so sites never see the server's address; `{session}` keeps one exit address per request.
export const sourceProxy = Config.option(Config.Redacted('STASH_PROXY'))
