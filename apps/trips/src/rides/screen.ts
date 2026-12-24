import {Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {paneNotice} from '@deslop/runtime/client/pane'
import {isSavedRead} from '@deslop/runtime/client/snapshot'

import type {Board} from './contract.ts'

// The board shown, live or saved: it stands through an outage, of the sign-in too, never through a refusal. Only a live one in reach is current and takes writes.
export function shownBoard(model: {
	account: AsyncResult.AsyncResult<unknown, unknown>
	board: AsyncResult.AsyncResult<Board, unknown>
	reachable: boolean
}) {
	const local = isSavedRead(model.board)
	const refused = AsyncResult.isFailure(model.account) && isDeniedCause(model.account.cause)
	const snapshot = Option.filter(AsyncResult.value(model.board), () => !refused)
	return {
		local,
		notice: paneNotice([model.board, model.account], 'Trips'),
		snapshot,
		// The live board kept through an outage: its legs stay, but it may not be current.
		stale:
			!local &&
			Option.isSome(snapshot) &&
			(!model.reachable || AsyncResult.isFailure(model.board) || AsyncResult.isFailure(model.account))
	}
}
