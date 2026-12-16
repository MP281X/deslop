import {Array, Cause, DateTime, Function, HashSet, Number, Option, Record, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {inZone} from '@deslop/components/format'
import {blockingFailure, isDeniedCause} from '@deslop/runtime/client/live-stream'

import {FlightsError, tripNumberOf} from './contract.ts'
import type {Flight, FlightId, FlightList, ReadBoard} from './contract.ts'
import {daysBetween, samePlace} from './shared.ts'

import type {LocalBoard} from '#itinerary/contract.ts'

// The most of a server message a share's cause repeats.
const CAUSE_LENGTH = 240

const UNCONFIRMED = 'Booking unconfirmed'

// A rebooking can replace the service id. Only follow a removed flight to a new one
// when the same ticket identifies a single replacement on that route and date.
function sameTicket(before: Flight, after: Flight) {
	return (
		samePlace(before.from, after.from) &&
		samePlace(before.to, after.to) &&
		daysBetween(before.departs, before.from.timeZone, after.departs, after.from.timeZone) === 0 &&
		Array.some(before.travellers, person =>
			Option.exists(person.ticket, ticket =>
				Array.some(after.travellers, other => Option.contains(other.ticket, ticket))
			)
		)
	)
}

function uniqueMatch(flight: Flight, candidates: FlightList) {
	const matches = Array.filter(candidates, other => sameTicket(flight, other))
	return matches.length === 1 ? Array.head(matches) : Option.none<Flight>()
}

export function changedNumbers(before: FlightList, after: FlightList, marked: readonly FlightId[]) {
	const changed = HashSet.fromIterable(marked)
	const old = Record.fromIterableBy(before, Struct.get('id'))
	const kept = HashSet.fromIterable(Array.map(after, Struct.get('id')))
	const removed = Array.filter(before, flight => flight.mode === 'flight' && !HashSet.has(kept, flight.id))
	const added = Array.filter(after, flight => flight.mode === 'flight' && !Record.has(old, flight.id))
	return pipe(
		after,
		Array.filter(flight => flight.mode === 'flight' && String.isNonEmpty(flight.number)),
		Array.filter(flight => {
			if (HashSet.has(changed, flight.id)) return true
			return pipe(
				Record.get(old, flight.id),
				Option.orElse(() =>
					Option.filter(uniqueMatch(flight, removed), former => Option.isSome(uniqueMatch(former, added)))
				),
				Option.exists(
					former =>
						String.isNonEmpty(former.number) &&
						(former.airlineCode !== flight.airlineCode || tripNumberOf(former.number) !== tripNumberOf(flight.number))
				)
			)
		}),
		Array.map(Struct.get('id'))
	)
}

// Board timestamps come from the successful read or saved snapshot, never the failed refresh.
export function notCurrent(read: ReturnType<typeof shownBoard>, overdue: Option.Option<string> = Option.none()) {
	if (read.settling) return undefined
	if (!read.local && !read.stale) return Option.getOrUndefined(overdue)
	const reason =
		read.failureReason ?? (read.local ? 'Showing saved trips while reconnecting.' : 'Connection lost. Reconnecting…')
	const summary = Option.match(read.updatedAt, {
		onNone: () => reason,
		onSome: at => `${reason} Last updated ${inZone(at, 'day')} at ${inZone(at, 'minute')}.`
	})
	return Option.match(overdue, {onNone: () => summary, onSome: detail => `${summary} ${detail}`})
}

// The saved board shows at once in place of a live one not yet read, through a pending sign-in, a stall and an outage, but never after a refusal; the reads layer withholds the copy once credentials change or the account is blocked. It takes no writes, and it says it is saved only once the live read failed, the server is out of reach or the first moments passed.
export function shownBoard(model: {
	account: AsyncResult.AsyncResult<unknown, unknown>
	board: AsyncResult.AsyncResult<ReadBoard, unknown>
	copy: Option.Option<LocalBoard>
	reachable: boolean
	waited: boolean
}) {
	const problem = Option.orElse(blockingFailure(model.account), () => blockingFailure(model.board))
	const live = AsyncResult.value(model.board)
	const previous = AsyncResult.isFailure(model.board) ? model.board.previousSuccess : Option.none()
	const success = AsyncResult.isSuccess(model.board) ? Option.some(model.board) : previous
	const local = Option.filter(
		model.copy,
		() => Option.isNone(live) && !isDeniedCause(Option.getOrElse(problem, () => Cause.empty))
	)
	return {
		failureReason: AsyncResult.isFailure(model.board)
			? pipe(
					Cause.findErrorOption(model.board.cause),
					Option.filter(Schema.is(FlightsError)),
					Option.map(Struct.get('message')),
					Option.getOrUndefined
				)
			: undefined,
		local: Option.isSome(local),
		problem: Option.filter(problem, () => Option.isNone(local)),
		settling: Option.isSome(local) && model.reachable && !model.waited && Option.isNone(problem),
		signOut: Option.exists(local, Struct.get('signOut')),
		// The live board kept through an outage: its legs stay, but it may not be current and takes no writes.
		snapshot: pipe(
			local,
			Option.map(Struct.get('board')),
			Option.orElse(() => live)
		),
		stale:
			Option.isSome(live) &&
			(!model.reachable || AsyncResult.isFailure(model.board) || AsyncResult.isFailure(model.account)) &&
			Option.isNone(problem),
		updatedAt: pipe(
			local,
			Option.map(Struct.get('savedAt')),
			Option.orElse(() => Option.map(success, result => DateTime.makeUnsafe(result.timestamp)))
		)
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
