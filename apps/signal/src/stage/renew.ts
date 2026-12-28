// The page and the server that sent it: another version, or a part that never came, is only cured by a fresh page.
import {Array, Effect, MutableRef, Predicate, Schedule, String} from 'effect'

import {HttpClientRequest} from 'effect/http'

import {fetchDecoded, okText} from '@deslop/runtime/shared/fetch'

import {SIGNS, StoodStill, standsStill, tellTrouble} from '#stretch/signs.ts'

// Seconds in which a part of the program must come, or anything else the opening waits for.
const PART = 10

const reload = Effect.andThen(
	Effect.sync(() => {
		location.reload()
	}),
	Effect.never
)

const page = Effect.ensuring(
	fetchDecoded(HttpClientRequest.get('/'), okText, '3 seconds'),
	Effect.sync(() => MutableRef.increment(SIGNS))
)

// Another version by now: this page never plays with it.
export function renewed(entryPath: string) {
	return page.pipe(
		Effect.flatMap(html => (String.includes(html, entryPath) ? Effect.void : reload)),
		Effect.ignore({log: 'Debug', message: 'The server is not back yet'})
	)
}

// Loads the page anew once there is a server to load it from: without one the browser would show a page of its own. An opening that got in meanwhile is left alone.
export const again = page.pipe(
	Effect.tapError(() =>
		Effect.sync(() => {
			tellTrouble('line')
		})
	),
	Effect.retry({schedule: Schedule.spaced('2 seconds'), times: 1800, while: Predicate.isNotUndefined}),
	Effect.andThen(Effect.suspend(() => (document.getElementById('cover')?.className === 'done' ? Effect.void : reload)))
)

// A part of this page's program. Safari never asks again for one that failed, so a fresh page does; one that is fresh already says that it can't go on.
export const part = Effect.fn('Renew.part')(<A>(load: () => PromiseLike<A>) =>
	Effect.tryPromise({catch: () => new StoodStill('A part of the page'), try: load}).pipe(
		Effect.raceFirst(standsStill('A part of the page', SIGNS, PART)),
		Effect.tap(() => Effect.sync(() => MutableRef.increment(SIGNS))),
		Effect.tapError(() =>
			Array.some(
				performance.getEntriesByType('navigation'),
				entry => entry instanceof PerformanceNavigationTiming && entry.type === 'reload'
			)
				? Effect.void
				: again
		)
	)
)
