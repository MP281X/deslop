import {Router} from '@effect/ui'

import {Array, Effect, Option, Stream, SubscriptionRef, pipe} from 'effect'

type AppHistory = {readonly entries: readonly string[]; readonly index: number; readonly seq: number}
type AppLocation = {readonly action: Router.Action; readonly seq: number; readonly url: string}

// fallow-ignore-next-line unused-export private-type-leak -- Navigation uses this fold here; the export allows tests to exercise it with plain values.
export function move(history: AppHistory, location: AppLocation) {
	if (location.seq <= history.seq) return history
	if (location.action === 'push') {
		return {
			entries: pipe(history.entries, Array.take(history.index + 1), Array.append(location.url)),
			index: history.index + 1,
			seq: location.seq
		}
	}
	if (location.action === 'replace') {
		return {
			entries: Array.map(history.entries, (entry, at) => {
				if (at === history.index) return location.url
				return entry
			}),
			index: history.index,
			seq: location.seq
		}
	}
	// The Router doesn't expose the browser's history index. Only trust a pop to a known, unambiguous entry.
	function matches(entry: string) {
		return entry === location.url
	}
	return pipe(
		history.entries,
		Array.findFirstIndex(matches),
		Option.filter(index => pipe(history.entries, Array.findLastIndex(matches), Option.contains(index))),
		Option.match({
			onNone: () => ({entries: [location.url], index: 0, seq: location.seq}),
			onSome: index => ({entries: history.entries, index, seq: location.seq})
		})
	)
}

export function backOrHome(home: Router.Location['route']) {
	return Effect.gen(function* () {
		const router = yield* Router.Router
		const initial = router.location()
		const history = yield* SubscriptionRef.make<AppHistory>({entries: [initial.url], index: 0, seq: initial.seq})
		yield* pipe(
			router.changes,
			Stream.runForEach(location => SubscriptionRef.update(history, state => move(state, location))),
			Effect.forkScoped({startImmediately: true})
		)
		return () =>
			Stream.runForEachWhile(SubscriptionRef.changes(history), state => {
				// The location may have changed before the history observer caught up.
				if (state.seq < router.location().seq) return Effect.succeed(true)
				if (state.index === 0) return Effect.as(router.replace(home), false)
				return Effect.as(router.back, false)
			})
	})
}
