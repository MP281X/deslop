import {Array, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {isShownDone} from '@deslop/runtime/client/actions'
import type {Actions} from '@deslop/runtime/client/actions'
import type {Session} from '@deslop/runtime/client/app-shell'
import {paneNotice} from '@deslop/runtime/client/pane'
import {isSavedRead} from '@deslop/runtime/client/snapshot'

import {Board} from './contract.ts'
import type {RideId} from './contract.ts'

// The board and what was asked of it.
export type BoardModel = Pick<Actions<RideId>, 'shown'> & {readonly board: AsyncResult.AsyncResult<Board, unknown>}

// The board as every part of Trips draws it, live or saved: a ride deleted here is gone with its tickets before the server says so. The same one until something changes, as what is drawn from it is kept by it.
export function boardOf(model: BoardModel) {
	function stands(id: RideId) {
		return !isShownDone(model, deleted => deleted === id)
	}
	return Option.map(AsyncResult.value(model.board), board =>
		Array.isReadonlyArrayEmpty(model.shown)
			? board
			: Board.make({
					documents: Array.filter(board.documents, doc => stands(doc.rideId)),
					rides: Array.filter(board.rides, ride => stands(ride.id))
				})
	)
}

// How current the board shown is: it stands through an outage, of the sign-in too. Only a live one in reach is current and takes writes.
export function boardState(model: Pick<BoardModel, 'board'>, session: Session) {
	const local = isSavedRead(model.board)
	return {
		// The live board kept through an outage: its legs stay, but it may not be current.
		current:
			!local && session.reachable && !AsyncResult.isFailure(model.board) && !AsyncResult.isFailure(session.account),
		local,
		notice: paneNotice([model.board, session.account], {app: 'Trips', session})
	}
}
