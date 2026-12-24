import {Array, Effect, Number, Stream, SubscriptionRef, pipe} from 'effect'

import {Router} from 'effect/ui'

// `base` is the Router's history index of `entries[0]`.
export type AppHistory = {
	readonly base: number
	readonly entries: readonly string[]
	readonly index: number
	readonly seq: number
}
export type AppLocation = {
	readonly action: Router.Action
	readonly index: number
	readonly seq: number
	readonly url: string
}

// The Router keeps `seq` on fragment-only moves, so every event is placed by its own history index.
export function move(history: AppHistory, location: AppLocation): AppHistory {
	if (location.seq < history.seq) return history
	const index = location.index - history.base
	// A fragment move after a replace keeps its action and seq but advances to the next unrecorded entry.
	const action = location.seq === history.seq && index === history.entries.length ? 'push' : location.action
	// An event outside the entries seen so far, such as a pop before this session's first one, starts over from there.
	if (!Number.between(index, {maximum: history.entries.length - (action === 'push' ? 0 : 1), minimum: 0})) {
		return {base: location.index, entries: [location.url], index: 0, seq: location.seq}
	}
	if (action === 'push') {
		return {
			base: history.base,
			entries: pipe(history.entries, Array.take(index), Array.append(location.url)),
			index,
			seq: location.seq
		}
	}
	if (action === 'replace') {
		return {
			base: history.base,
			entries: Array.map(history.entries, (entry, at) => {
				if (at === index) return location.url
				return entry
			}),
			index,
			seq: location.seq
		}
	}
	return {base: history.base, entries: history.entries, index, seq: location.seq}
}

export const trackHistory = Effect.gen(function* () {
	const router = yield* Router.Router
	const initial = router.location()
	const history = yield* SubscriptionRef.make<AppHistory>({
		base: initial.index,
		entries: [initial.url],
		index: 0,
		seq: initial.seq
	})
	yield* router.changes.pipe(
		Stream.runForEach(location => SubscriptionRef.update(history, state => move(state, location))),
		Effect.forkScoped({startImmediately: true})
	)
	return Stream.filter(SubscriptionRef.changes(history), state => state.seq >= router.location().seq)
})
