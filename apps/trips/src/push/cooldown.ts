import {Cache, Effect} from 'effect'

// Push rounds can wake repeatedly for the same flight. A failed target waits from the answer, not the round's start.
export const cooldowns = Effect.map(
	Cache.make<string, void>({capacity: 1024, lookup: () => Effect.void, timeToLive: '1 minute'}),
	held => ({defer: (key: string) => Cache.set(held, key, undefined), held: (key: string) => Cache.has(held, key)})
)
