import {Effect, RcMap, Scope, Semaphore} from 'effect'

// Runs an effect holding its key's one permit; other keys never wait for it.
export type KeyedLock<K> = <A, E, R>(key: K, effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>

// A key's permit lives while anyone holds or awaits it, so every concurrent caller of one key shares it; the lock's own scope ends them all.
export const keyedLock = Effect.fn('KeyedLock.make')(function* <K>() {
	// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- RcMap shares one permit per active key and releases it after the last waiter exits.
	const locks = yield* RcMap.make({lookup: (_key: K) => Semaphore.make(1)})
	return <A, E, R>(key: K, effect: Effect.Effect<A, E, R>) =>
		Effect.scopedWith(scope =>
			RcMap.get(locks, key).pipe(
				Effect.provideService(Scope.Scope, scope),
				Effect.flatMap(lock => Semaphore.withPermit(lock, effect))
			)
		)
})
