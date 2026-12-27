import {Array, DateTime, Effect, Equal, Exit, Function, MutableRef, HashMap, Option, Struct, pipe} from 'effect'

import type {Atom, AtomRegistry} from 'effect/reactivity'

import {isDeniedCause} from '@deslop/runtime/client/live-stream'

import type {ReadingSave} from '#chapters/contract.ts'
import type {Unsent} from '#progress/shared.ts'

// Sends the places kept here in the order they were read, one at a time. A round answers whether it is done: uncertain writes stay pending until a new progress stream reconciles them.
export function unsentWrites<E>(
	registry: AtomRegistry.AtomRegistry,
	access: {active: (generation: number) => boolean; recheck: () => void},
	unsentAtom: Atom.Writable<Unsent, Unsent>,
	write: (save: ReadingSave, active: () => boolean) => Effect.Effect<boolean, E>
) {
	const accepted = MutableRef.make<Unsent>(HashMap.empty())
	return Effect.fnUntraced(function* (generation: number) {
		const send = Effect.fnUntraced(function* (save: ReadingSave) {
			if (!access.active(generation) || pipe(accepted, MutableRef.get, HashMap.get(save.key), Option.contains(save))) {
				return true
			}
			const taken = yield* Effect.exit(write(save, () => access.active(generation)))
			// Another sign-in by now has places of its own, which this answer says nothing about.
			if (!access.active(generation)) return true
			if (Exit.isFailure(taken)) {
				if (!isDeniedCause(taken.cause)) return false
				access.recheck()
				return true
			}
			// Refused, so another reader's place holds. A page turned since is asked for on its own.
			if (taken.value) {
				MutableRef.update(accepted, HashMap.set(save.key, save))
			} else {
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
