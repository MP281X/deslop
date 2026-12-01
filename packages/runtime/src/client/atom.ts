import {Stream} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'
import type {AtomRegistry} from 'effect/reactivity'

export function observe<A, M>(atom: Atom.Atom<A>, read: (value: A) => M) {
	return Stream.map(Atom.toStream(atom), read)
}

export function refreshFailed<A, E>(
	registry: AtomRegistry.AtomRegistry,
	atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>
) {
	if (AsyncResult.isFailure(registry.get(atom))) registry.refresh(atom)
}
