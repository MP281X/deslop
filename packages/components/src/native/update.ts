import {Effect, Option} from 'effect'

import {Atom, AtomRegistry} from 'effect/reactivity'

// The device's one registry for the newer version: the iPhone shell reports it, and the bar on every screen draws it.
const registry = AtomRegistry.make()
const restartAtom = Atom.keepAlive(Atom.make(Option.none<Effect.Effect<void>>()))

// Sets the restart into the newer version the iPhone has downloaded, or none while there is no newer version.
export function setRestart(restart: Option.Option<Effect.Effect<void>>) {
	registry.set(restartAtom, restart)
}

export const restartStream = AtomRegistry.toStream(registry, restartAtom)

export const restart = Effect.suspend(() => Option.getOrElse(registry.get(restartAtom), () => Effect.void))
