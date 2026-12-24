import {Array, DateTime, Effect, Equal, Exit, Function, HashMap, Option, Struct, pipe} from 'effect'

import type {Atom, AtomRegistry} from 'effect/reactivity'

import {isDeniedCause} from '@deslop/runtime/client/live-stream'

import type {ReadingSave} from '#chapters/contract.ts'
import type {Unsent} from '#progress/shared.ts'

// Sends the places kept here in the order they were read, one at a time. A round answers whether it is done: whatever the server gave no answer to stays kept and is tried again.
export function unsentWrites<E>(
	registry: AtomRegistry.AtomRegistry,
	access: {active: (generation: number) => boolean; recheck: () => void},
	unsentAtom: Atom.Writable<Unsent, Unsent>,
	write: (save: ReadingSave, active: () => boolean) => Effect.Effect<boolean, E>
) {
	return Effect.fnUntraced(function* (generation: number) {
		const send = Effect.fnUntraced(function* (save: ReadingSave) {
			if (!access.active(generation)) return true
			const taken = yield* Effect.exit(write(save, () => access.active(generation)))
			// Another sign-in by now has places of its own, which this answer says nothing about.
			if (!access.active(generation)) return true
			if (Exit.isFailure(taken)) {
				if (!isDeniedCause(taken.cause)) return false
				registry.set(unsentAtom, HashMap.empty())
				access.recheck()
				return true
			}
			// Refused, so another reader's place holds. A page turned since is asked for on its own.
			if (!taken.value) {
				const newer = Option.filter<ReadingSave>(kept => !Equal.equals(kept.readAt, save.readAt))
				registry.set(unsentAtom, HashMap.modifyAt(registry.get(unsentAtom), save.key, newer))
			}
			return true
		})
		return yield* pipe(
			HashMap.values(registry.get(unsentAtom)),
			Array.sortWith(Struct.get('readAt'), DateTime.Order),
			Effect.forEach(send, {concurrency: 1}),
			Effect.map(Array.every(Function.identity))
		)
	})
}
