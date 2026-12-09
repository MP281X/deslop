import {Array, Effect, Equal, Function, HashMap, Option, Schedule, Stream, pipe} from 'effect'

import {SqlError} from 'effect/sql'

import type {Board, BoardCut, FlightsError} from './contract.ts'

const EMPTY: Board = {documents: [], flights: []}

function changed(patch: {removed: readonly unknown[]; upserted: readonly unknown[]}) {
	return Array.isReadonlyArrayNonEmpty(patch.removed) || Array.isReadonlyArrayNonEmpty(patch.upserted)
}

function delta<A>(before: readonly A[], current: readonly A[], key: (row: A) => string) {
	const old = pipe(
		before,
		Array.map(row => [key(row), row] as const),
		HashMap.fromIterable
	)
	const next = pipe(
		current,
		Array.map(row => [key(row), row] as const),
		HashMap.fromIterable
	)
	return {
		removed: Array.filter(before, row => !HashMap.has(next, key(row))),
		upserted: Array.filter(
			current,
			row =>
				!pipe(
					old,
					HashMap.get(key(row)),
					Option.exists(found => Equal.equals(found, row))
				)
		)
	}
}

// A slow reader drops snapshots, never patches: each patch is from the last board that reader saw.
export function boardEvents<E>(watch: Stream.Stream<Board & {cut: BoardCut}, E>) {
	return watch.pipe(
		Stream.buffer({capacity: 1, strategy: 'sliding'}),
		Stream.mapAccum(
			() => Option.none<Board & {cut: BoardCut}>(),
			(previous, board) => {
				const before = Option.getOrElse(previous, Function.constant(EMPTY))
				const reset = Option.isNone(previous)
				const flightDelta = delta(before.flights, board.flights, flight => flight.id)
				const flights = {removed: Array.map(flightDelta.removed, flight => flight.id), upserted: flightDelta.upserted}
				const documents = delta(before.documents, board.documents, row => `${row.flightId}:${row.id}`)
				if (
					reset ||
					changed(flights) ||
					changed(documents) ||
					Option.exists(previous, last => last.cut.revision !== board.cut.revision)
				) {
					return [Option.some(board), [{cut: board.cut, documents, flights, reset}]] as const
				}
				return [Option.some(board), []] as const
			}
		)
	)
}

// The watcher replays the latest committed board; a round never waits indefinitely for its first value.
export function latestBoard(watch: Stream.Stream<Board, FlightsError>) {
	return Stream.runHead(watch).pipe(Effect.timeout('5 seconds'), Effect.map(Option.getOrUndefined))
}

export function retryBoard<A>(watch: Stream.Stream<A, FlightsError>) {
	return Stream.retry(watch, $ =>
		$(Schedule.recurs(2)).pipe(
			Schedule.addDelay(Function.constant(Effect.succeed('5 seconds'))),
			Schedule.while(metadata => Option.exists(metadata.input.cause, SqlError.isSqlError))
		)
	)
}
