import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Option, Schema, Struct} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {RETRY} from '@deslop/components/panes'
import {Failure, NO_ACTIONS, answered, begun} from '@deslop/runtime/client/actions'
import {Session} from '@deslop/runtime/client/app-shell'
import {savedRead} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'

import {Board, Place, Reservation, Ride, RideDocument, DocumentId, RideId, RidesError} from './contract.ts'
import {boardOf, boardState} from './screen.ts'

const LAST_UPDATE = DateTime.makeUnsafe('2026-11-23T09:00:00Z')
const HOME = Schema.decodeSync(Place)({city: 'Udine', name: 'Udine', timeZone: 'UTC'})

function ride(id: RideId) {
	return Ride.make({
		airline: 'Trenitalia',
		airlineCode: 'R',
		arrives: DateTime.addDuration(LAST_UPDATE, '2 hours'),
		boardingAt: Option.none(),
		departs: DateTime.addDuration(LAST_UPDATE, '1 hour'),
		from: HOME,
		id,
		live: Option.none(),
		mode: 'train',
		number: '9713',
		reservation: Reservation.make({
			boardingPass: false,
			coach: Option.none(),
			seat: Option.none(),
			status: 'confirmed'
		}),
		to: HOME
	})
}

it('says whether the board shown is a saved copy or not current, and why, and stands through an outage', () => {
	const board = Board.make({documents: [], rides: []})
	const cause = Cause.fail(RidesError.make({message: 'The trips storage failed.'}))
	assert.deepStrictEqual(boardState({board: AsyncResult.success(board)}, Session.initial), {
		current: true,
		local: false,
		notice: Option.none()
	})
	assert.isFalse(
		boardState(
			{board: AsyncResult.success(board)},
			Session.make({
				...Struct.pick(Session.initial, ['account', 'blocked', 'generation', 'mismatch', 'outside']),
				reachable: false
			})
		).current
	)
	assert.deepStrictEqual(
		boardState(
			{board: AsyncResult.failure(cause, {previousSuccess: Option.some(AsyncResult.success(board))})},
			Session.initial
		),
		{current: false, local: false, notice: Option.some({act: Option.some(RETRY), text: 'The trips storage failed.'})}
	)
	const unavailable = AsyncResult.fail(AuthError.make({message: 'No answer.', reason: 'Unavailable'}))
	const saved = {board: savedRead(board, LAST_UPDATE, {waiting: true}), shown: []}
	assert.deepStrictEqual(
		boardState(
			saved,
			Session.make({
				...Struct.pick(Session.initial, ['blocked', 'generation', 'mismatch', 'outside', 'reachable']),
				account: unavailable
			})
		),
		{current: false, local: true, notice: Option.none()}
	)
	assert.deepStrictEqual(boardOf(saved), Option.some(board))
})

it('leaves out a ride deleted here and its tickets at once, and shows it again when the delete is refused', () => {
	const [gone, stays] = [
		RideId.make('00000000-0000-4000-8000-000000000001'),
		RideId.make('00000000-0000-4000-8000-000000000002')
	]
	const id = DocumentId.make('0f6a3b1e-4c1d-4a8e-9b3a-2f1e6d7c8b9a')
	// One ticket for both.
	const documents = [
		RideDocument.make({addedAt: LAST_UPDATE, id, mime: 'application/pdf', rideId: gone}),
		RideDocument.make({addedAt: LAST_UPDATE, id, mime: 'application/pdf', rideId: stays})
	]
	const board = Board.make({documents, rides: [ride(gone), ride(stays)]})
	const model = {...NO_ACTIONS, board: AsyncResult.success(board)}
	const asked = {...model, ...begun(model, gone)}
	const left = Option.getOrThrow(boardOf(asked))
	assert.deepStrictEqual(Array.map(left.rides, Struct.get('id')), [stays])
	assert.deepStrictEqual(Array.map(left.documents, Struct.get('rideId')), [stays])
	const refused = answered(asked, {action: gone, failure: Option.some(Failure.make({cause: 'No.'}))})
	assert.strictEqual(Option.getOrThrow(boardOf({...asked, ...refused})), board)
})
