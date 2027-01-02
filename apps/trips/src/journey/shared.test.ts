import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Schema} from 'effect'

import {paceOf} from './shared.ts'

import {Ride, RideId, RideTracking, Place, Reservation} from '#rides/contract.ts'

function at(time: string) {
	return DateTime.makeUnsafe(`2026-11-23T${time}:00Z`)
}

const PLACE = Schema.decodeSync(Place)({name: 'Udine', timeZone: 'UTC'})

// Leaves at 11:23 and arrives at 13:10.
function ride(mode: Ride['mode'], live: Option.Option<typeof RideTracking.Encoded> = Option.none()) {
	return Ride.make({
		airline: 'Trenitalia',
		airlineCode: 'FR',
		arrives: at('13:10'),
		boardingAt: Option.liftPredicate(at('10:40'), () => mode === 'flight'),
		departs: at('11:23'),
		from: PLACE,
		id: RideId.make('00000000-0000-4000-8000-000000000001'),
		live: Option.map(live, Schema.decodeSync(RideTracking)),
		mode,
		number: '9729',
		reservation: Reservation.make({boardingPass: false, status: 'confirmed'}),
		to: PLACE
	})
}

function paces(mode: Ride['mode'], times: readonly string[]) {
	return Array.map(times, time => paceOf(ride(mode), at(time)))
}

it('is green while there is time and on board, and amber from when it is time to go', () => {
	assert.deepStrictEqual(paces('train', ['10:31', '11:07', '11:08', '11:22', '11:23', '13:00']), [
		'healthy',
		'healthy',
		'warning',
		'warning',
		'healthy',
		'healthy'
	])
	assert.deepStrictEqual(paces('flight', ['10:39', '10:40', '11:23']), ['healthy', 'warning', 'healthy'])
})

function late(time: string, state: RideTracking['state'], checked = time) {
	const now = at(time)
	const stamp = DateTime.toEpochMillis(at(checked))
	return paceOf(
		ride(
			'train',
			Option.some({
				arrivalEstimated: DateTime.toEpochMillis(at('13:28')),
				checkedAt: stamp,
				departureEstimated: DateTime.toEpochMillis(at('11:41')),
				state,
				statusCheckedAt: stamp
			})
		),
		now
	)
}

it('is red while a ride leaves late, green once it left, however late it arrives, and red when it will not run', () => {
	assert.deepStrictEqual(
		[late('10:31', 'scheduled'), late('11:35', 'scheduled'), late('11:50', 'departed'), late('10:31', 'cancelled')],
		['error', 'error', 'healthy', 'error']
	)
	// The clock passed its new time before the next report, or a report since still has it waiting.
	assert.deepStrictEqual([late('11:42', 'scheduled', '11:40'), late('11:42', 'scheduled')], ['healthy', 'error'])
	// Once past its arrival while still moving, it turns amber instead of staying green.
	assert.deepStrictEqual(
		[late('13:27', 'departed'), late('13:28', 'departed'), late('13:48', 'departed')],
		['healthy', 'warning', 'warning']
	)
})
