import {Array, Function, Number, Option, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {paneNotice} from '@deslop/runtime/client/pane'
import {isSavedRead} from '@deslop/runtime/client/snapshot'

import type {Board} from './contract.ts'

// The most of a server message a share's cause repeats.
const CAUSE_LENGTH = 240

const UNCONFIRMED = 'Booking unconfirmed'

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

export type ShareId = typeof ShareId.Type
export const ShareId = pipe(Schema.String, Schema.check(Schema.isUUID()), Schema.brand('ShareId'))

// A booking shared to Trips from another app and queued on the iPhone until the server answers: still on its way, failed and worth sending again, refused for good, or taken with something to check. Every state but sending says what happened and why.
export class QueuedShare extends Schema.Class<QueuedShare, {readonly brand: unique symbol}>('trips/QueuedShare')({
	cause: Schema.String,
	id: ShareId,
	state: Schema.Literals(['failed', 'refused', 'sending', 'taken']),
	title: Schema.String
}) {}

// What the share queue on the iPhone reports for one booking: on its way, stopped before any answer, or the server's answer as the queue recorded it, with status 0 when none arrived.
export type NativeShare = typeof NativeShare.Type
export const NativeShare = Schema.TaggedUnion({
	Answered: {
		id: ShareId,
		message: Schema.String,
		status: Schema.Int,
		unmatched: Schema.OptionFromOptionalKey(Schema.Int)
	},
	Interrupted: {id: ShareId},
	Sending: {id: ShareId}
})

export class NativeShares extends Schema.Class<NativeShares, {readonly brand: unique symbol}>('trips/NativeShares')({
	accepted: Schema.Finite,
	queued: Schema.Array(NativeShare)
}) {}

// A message the server wrote for a person, never a page a proxy or a sign-in put in its place.
function spoken(message: string) {
	const text = String.trim(message)
	if (String.isEmpty(text) || String.includes(text, '<')) return Option.none()
	if (String.length(text) <= CAUSE_LENGTH) return Option.some(text)
	return Option.some(`${String.trimEnd(String.slice(text, 0, Number.decrement(CAUSE_LENGTH)))}…`)
}

// What the server's answer means for the share: taken with something to check, worth sending again, or refused for good.
function answered(status: number, said: Option.Option<string>, unmatched: Option.Option<number>) {
	if (status === 0) {
		return {
			cause: Option.match(said, {
				onNone: Function.constant('Check Trips before sending again. Trips couldn’t be reached.'),
				onSome: text => `Check Trips before sending again. Trips couldn’t be reached. ${text}`
			}),
			state: 'failed' as const,
			title: UNCONFIRMED
		}
	}
	if (status >= 200 && status < 300) {
		return Option.match(unmatched, {
			onNone: () => ({
				cause: 'Trips didn’t confirm what changed. Check the trip.',
				state: 'taken' as const,
				title: 'Booking sent'
			}),
			onSome: count => ({
				cause: 'No reservation in Trips matches it.',
				state: 'taken' as const,
				title: count === 1 ? 'Cancellation not applied' : `${count} cancellations not applied`
			})
		})
	}
	if (status === 401) {
		return {cause: 'Sign in to Trips before sending again.', state: 'failed' as const, title: UNCONFIRMED}
	}
	if (status === 403) {
		return {
			cause: Option.getOrElse(said, Function.constant('Trips refused this iPhone’s sign-in.')),
			state: 'failed' as const,
			title: UNCONFIRMED
		}
	}
	if (status === 408 || status === 429 || status >= 500) {
		return {
			cause: Option.getOrElse(said, () => `Trips is unavailable right now (HTTP ${status}).`),
			state: 'failed' as const,
			title: UNCONFIRMED
		}
	}
	if (status >= 400) {
		return {
			cause: Option.getOrElse(said, () => `Trips couldn’t read this booking (HTTP ${status}).`),
			state: 'refused' as const,
			title: 'Booking not added'
		}
	}
	return {cause: `Trips answered unexpectedly (HTTP ${status}).`, state: 'failed' as const, title: UNCONFIRMED}
}

// The share as Trips says it: what happened, its cause in words, and whether another send can help.
export function queuedShare(share: NativeShare) {
	return QueuedShare.make({
		id: share.id,
		...NativeShare.match(share, {
			Answered: found => answered(found.status, spoken(found.message), found.unmatched),
			Interrupted: () => ({
				cause: 'Check Trips before sending again. The upload stopped before Trips answered.',
				state: 'failed' as const,
				title: UNCONFIRMED
			}),
			Sending: () => ({cause: '', state: 'sending' as const, title: ''})
		})
	})
}

// What the queue holds after a look, and how many shares the server took since the last one.
export class SettledShares extends Schema.Class<SettledShares, {readonly brand: unique symbol}>('trips/SettledShares')({
	accepted: Schema.Finite,
	queued: Schema.Array(QueuedShare)
}) {}

export function settledShares(report: NativeShares) {
	return SettledShares.make({accepted: report.accepted, queued: Array.map(report.queued, queuedShare)})
}
