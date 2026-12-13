import {Array, Effect, Equal, Function, HashMap, Option, Schedule, Stream, Struct, Tuple, pipe} from 'effect'

import {SqlError} from 'effect/sql'

import {Board, BoardCut, BoardEvent, FlightDocument} from './contract.ts'
import type {FlightsError} from './contract.ts'

import {changed} from '#board/shared.ts'

const EMPTY = Board.make({documents: [], flights: []})

// The committed board at the write that made it.
export class CutBoard extends Board.extend<CutBoard>('trips/CutBoard')({cut: BoardCut}) {}

function delta<A>(before: readonly A[], current: readonly A[], key: (row: A) => unknown) {
	const old = pipe(
		before,
		Array.map(row => Tuple.make(key(row), row)),
		HashMap.fromIterable
	)
	const next = pipe(
		current,
		Array.map(row => Tuple.make(key(row), row)),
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
export function boardEvents<E>(watch: Stream.Stream<CutBoard, E>) {
	return watch.pipe(
		Stream.buffer({capacity: 1, strategy: 'sliding'}),
		Stream.mapAccum(
			() => Option.none<CutBoard>(),
			(previous, board) => {
				const before = Option.getOrElse(previous, Function.constant(EMPTY))
				const reset = Option.isNone(previous)
				const flightDelta = delta(before.flights, board.flights, flight => flight.id)
				const flights = {removed: Array.map(flightDelta.removed, Struct.get('id')), upserted: flightDelta.upserted}
				const documents = delta(before.documents, board.documents, FlightDocument.key)
				if (
					reset ||
					changed(flights) ||
					changed(documents) ||
					Option.exists(previous, last => last.cut.revision !== board.cut.revision)
				) {
					return Tuple.make(Option.some(board), [BoardEvent.make({cut: board.cut, documents, flights, reset})])
				}
				return Tuple.make(Option.some(board), [])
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
