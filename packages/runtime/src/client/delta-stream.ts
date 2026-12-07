import {Array, Stream} from 'effect'

// Each subscription starts empty but only emits after a delta, including on retry.
export function foldDeltas<A, D, E, R>(source: Stream.Stream<D, E, R>, reduce: (shown: readonly A[], delta: D) => A[]) {
	return source.pipe(Stream.scan(Array.empty<A>, reduce), Stream.drop(1))
}
