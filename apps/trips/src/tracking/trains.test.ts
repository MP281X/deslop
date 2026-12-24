import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, Option, Schema, Struct} from 'effect'

import {Italo, TrenitaliaCall, TrenitaliaRun, italoTracking, lookupTrenitalia, trenitaliaTracking} from './trains.ts'

import {Ride, RideId, Place, Reservation} from '#rides/contract.ts'

// Rome's midnight on 6 Dec 2026, the day ViaggiaTreno keys FR 9505 by.
const MIDNIGHT = 1_796_511_600_000

function call(stazione: string, arrives: string, departs: string, platform: string) {
	return `{"actualFermataType":0,"arrivo_teorico":${arrives},"arrivoReale":null,"binarioEffettivoPartenzaDescrizione":"${platform}","binarioProgrammatoPartenzaDescrizione":"${platform}","partenza_teorica":${departs},"partenzaReale":null,"stazione":"${stazione}"}`
}

function rome(hours: number, minutes: number) {
	return MIDNIGHT + (hours * 60 + minutes) * 60_000
}

// FR 9505 on 6 Dec 2026 as ViaggiaTreno spells it.
const RUN = Schema.decodeSync(Schema.fromJsonString(TrenitaliaRun.fromTrenitalia))(
	`{"fermate":[${Array.join(
		[
			call('MILANO CENTRALE', 'null', `${rome(5, 10)}`, '16'),
			call('MILANO ROGOREDO', `${rome(5, 18)}`, `${rome(5, 20)}`, '8'),
			call('REGGIO EMILIA AV MEDIOPADANA', `${rome(5, 54)}`, `${rome(5, 56)}`, '4'),
			call('BOLOGNA C.LE/AV', `${rome(6, 24)}`, `${rome(6, 27)}`, '12')
		],
		','
	)}],"provvedimento":0,"ritardo":0}`
)

function train(airline: string, from: string, departs: number, arrives: number) {
	return Ride.make({
		airline,
		airlineCode: 'FR',
		arrives: DateTime.makeUnsafe(arrives),
		boardingAt: Option.none(),
		departs: DateTime.makeUnsafe(departs),
		from: Schema.decodeSync(Place)({city: 'Milano', code: 'MI', name: from, timeZone: 'Europe/Rome'}),
		id: RideId.make('7f0c8f8e-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
		live: Option.none(),
		mode: 'train',
		number: '9505',
		reservation: Reservation.make({boardingPass: false, status: 'confirmed'}),
		to: Schema.decodeSync(Place)({city: 'Bologna', code: 'BO', name: 'Bologna Centrale', timeZone: 'Europe/Rome'})
	})
}

const NOW = DateTime.makeUnsafe(rome(3, 0))

it('finds a booked leg at its booked minutes however the ticket spells its stations', () => {
	const live = trenitaliaTracking(RUN, train('Trenitalia', 'Rogoredo', rome(5, 20), rome(6, 24)), 'key', NOW)
	assert.deepStrictEqual(
		Option.map(live, found => [found.departureGate, found.arrivalEstimated]),
		Option.some([Option.some('8'), Option.some(DateTime.makeUnsafe(rome(6, 24)))])
	)
})

it('cancels a leg whose boarding call the operator dropped, diverts one whose destination it dropped, and minds no other call', () => {
	const booked = train('Trenitalia', 'Rogoredo', rome(5, 20), rome(6, 24))
	const states = Array.map([0, 1, 2, 3], index => {
		const calls = Array.map(RUN.calls, (found, at) =>
			at === index ? TrenitaliaCall.make(Struct.assign(found, {kind: 3})) : found
		)
		return Option.map(
			trenitaliaTracking(TrenitaliaRun.make(Struct.assign(RUN, {calls})), booked, 'key', NOW),
			Struct.get('state')
		)
	})
	assert.deepStrictEqual(states, Array.map(['scheduled', 'cancelled', 'scheduled', 'diverted'], Option.some))
})

it('takes a train seen further on as gone at its due time when the operator missed its departure', () => {
	const calls = Array.map(RUN.calls, (found, index) =>
		index === 2
			? TrenitaliaCall.make(Struct.assign(found, {arrived: Option.some(DateTime.makeUnsafe(rome(5, 53)))}))
			: found
	)
	const live = trenitaliaTracking(
		TrenitaliaRun.make(Struct.assign(RUN, {calls})),
		train('Trenitalia', 'Rogoredo', rome(5, 20), rome(6, 24)),
		'key',
		NOW
	)
	assert.deepStrictEqual(
		Option.map(live, found => [found.state, found.departureActual, found.departureEstimated]),
		Option.some(['airborne', Option.some(DateTime.makeUnsafe(rome(5, 20))), Option.none()])
	)
})

it('says nothing of a run that does not call at the booked minutes', () => {
	const live = trenitaliaTracking(RUN, train('Trenitalia', 'Milano Centrale', rome(5, 11), rome(6, 24)), 'key', NOW)
	assert.isTrue(Option.isNone(live))
})

it('applies Italo to the leg at its timetable clocks, not its station names', () => {
	const answer = Schema.decodeSync(Schema.fromJsonString(Italo.fromItalo))(
		'{"IsEmpty":false,"TrainSchedule":{"Distruption":{"DelayAmount":4,"Warning":false},"StazionePartenza":{"ActualArrivalPlatform":"9","ActualArrivalTime":null,"ActualDepartureTime":null,"EstimatedArrivalTime":null,"EstimatedDepartureTime":"05:20","LocationDescription":"Milano Rogoredo"},"StazioniFerme":[],"StazioniNonFerme":[{"ActualArrivalPlatform":null,"ActualArrivalTime":null,"ActualDepartureTime":null,"EstimatedArrivalTime":"06:24","EstimatedDepartureTime":"06:26","LocationDescription":"Bologna C.le"}]}}'
	)
	assert.deepStrictEqual(
		Option.map(italoTracking(answer, train('Italo', 'Rogoredo', rome(5, 20), rome(6, 24)), NOW), found => [
			found.departureGate,
			found.departureEstimated
		]),
		Option.some([Option.some('9'), Option.some(DateTime.makeUnsafe(rome(5, 24)))])
	)
})

it('takes nothing from an Italo run that did something later than now', () => {
	// Yesterday's run of the same timetable, whole.
	const answer = Schema.decodeSync(Schema.fromJsonString(Italo.fromItalo))(
		'{"IsEmpty":false,"TrainSchedule":{"Distruption":{"DelayAmount":0,"Warning":false},"StazionePartenza":{"ActualArrivalPlatform":"9","ActualArrivalTime":null,"ActualDepartureTime":"05:21","EstimatedArrivalTime":null,"EstimatedDepartureTime":"05:20","LocationDescription":"Milano Rogoredo"},"StazioniFerme":[{"ActualArrivalPlatform":null,"ActualArrivalTime":"06:24","ActualDepartureTime":null,"EstimatedArrivalTime":"06:24","EstimatedDepartureTime":"06:26","LocationDescription":"Bologna C.le"}],"StazioniNonFerme":[]}}'
	)
	function stateAt(hours: number, minutes: number) {
		const now = DateTime.makeUnsafe(rome(hours, minutes))
		return Option.map(
			italoTracking(answer, train('Italo', 'Rogoredo', rome(5, 20), rome(6, 24)), now),
			Struct.get('state')
		)
	}
	assert.deepStrictEqual(
		[stateAt(3, 20), stateAt(5, 30), stateAt(6, 24)],
		[Option.none(), Option.none(), Option.some('arrived')]
	)
})

it('counts a train as left once a later stop saw it, though its own departure was never recorded', () => {
	const run = TrenitaliaRun.make(
		Struct.assign(RUN, {
			calls: Array.map(RUN.calls, (stop, index) =>
				index === 2
					? TrenitaliaCall.make(Struct.assign(stop, {arrived: Option.some(DateTime.makeUnsafe(rome(5, 54)))}))
					: stop
			)
		})
	)
	function stateFrom(station: string, departs: number) {
		return Option.map(
			trenitaliaTracking(run, train('Trenitalia', station, departs, rome(6, 24)), 'key', NOW),
			Struct.get('state')
		)
	}
	assert.deepStrictEqual(stateFrom('Rogoredo', rome(5, 20)), Option.some('airborne'))
	// Seen reaching the traveller's own station, it has not left it.
	assert.deepStrictEqual(stateFrom('Reggio Emilia', rome(5, 56)), Option.some('scheduled'))
})

// An Italo run of two calls whose departure was never recorded.
function reachedItalo(clocks: {arrives: string; came: string; leaves: string}, ends: [number, number], now: number) {
	const answer = Schema.decodeSync(Schema.fromJsonString(Italo.fromItalo))(
		`{"IsEmpty":false,"TrainSchedule":{"Distruption":{"DelayAmount":0,"Warning":false},"StazionePartenza":{"ActualArrivalPlatform":"9","ActualArrivalTime":null,"ActualDepartureTime":null,"EstimatedArrivalTime":null,"EstimatedDepartureTime":"${clocks.leaves}","LocationDescription":"Milano Centrale"},"StazioniFerme":[{"ActualArrivalPlatform":null,"ActualArrivalTime":"${clocks.came}","ActualDepartureTime":null,"EstimatedArrivalTime":"${clocks.arrives}","EstimatedDepartureTime":null,"LocationDescription":"Bologna C.le"}],"StazioniNonFerme":[]}}`
	)
	return Option.map(
		italoTracking(answer, train('Italo', 'Milano Centrale', ...ends), DateTime.makeUnsafe(now)),
		found => [found.state, found.arrivalActual]
	)
}

it('dates every Italo clock by its own ride: a later stop once it was reached, a long ride late into the evening', () => {
	// The same run a day earlier reached Bologna at 08:31, which at 07:45 is still ahead.
	const morning = {arrives: '08:30', came: '08:31', leaves: '08:00'}
	assert.deepStrictEqual(reachedItalo(morning, [rome(8, 0), rome(9, 30)], rome(7, 45)), Option.none())
	assert.deepStrictEqual(
		reachedItalo(morning, [rome(8, 0), rome(9, 30)], rome(8, 40)),
		Option.some(['airborne', Option.none()])
	)
	assert.deepStrictEqual(
		reachedItalo({arrives: '17:00', came: '19:05', leaves: '07:00'}, [rome(7, 0), rome(17, 0)], rome(19, 10)),
		Option.some(['arrived', Option.some(DateTime.makeUnsafe(rome(19, 5)))])
	)
})

it('reads an Italo train that left just before midnight for a booking just after it', () => {
	const answer = Schema.decodeSync(Schema.fromJsonString(Italo.fromItalo))(
		'{"IsEmpty":false,"TrainSchedule":{"Distruption":{"DelayAmount":0,"Warning":false},"StazionePartenza":{"ActualArrivalPlatform":"9","ActualArrivalTime":null,"ActualDepartureTime":"23:59","EstimatedArrivalTime":null,"EstimatedDepartureTime":"00:02","LocationDescription":"Milano Centrale"},"StazioniFerme":[],"StazioniNonFerme":[]}}'
	)
	const live = italoTracking(
		answer,
		train('Italo', 'Milano Centrale', rome(0, 2), rome(1, 30)),
		DateTime.makeUnsafe(rome(0, 5))
	)
	assert.deepStrictEqual(
		Option.flatMap(live, Struct.get('departureActual')),
		Option.some(DateTime.makeUnsafe(rome(-1, 59)))
	)
})

function previous(before: string, after: string) {
	const run = TrenitaliaRun.make(
		Struct.assign(RUN, {
			calls: Array.map(RUN.calls, stop =>
				TrenitaliaCall.make(Struct.assign(stop, {plannedPlatform: Option.some(before), platform: Option.some(after)}))
			)
		})
	)
	return Option.map(
		trenitaliaTracking(run, train('Trenitalia', 'Milano Centrale', rome(5, 10), rome(6, 24)), 'key', NOW),
		Struct.get('previousGate')
	)
}

it('normalizes a whole Roman numeral and retains platform suffix changes', () => {
	assert.deepStrictEqual(previous('IV', '4'), Option.some(Option.none()))
	assert.deepStrictEqual(previous('1A', '1'), Option.some(Option.some('1A')))
})

it('takes no Italo call at a clock Rome shows twice on the booked day', () => {
	// The night summer time ends in Rome, 25 Oct 2026: 02:30 comes once at 00:30Z and again at 01:30Z.
	const arrives = DateTime.toEpochMillis(DateTime.makeUnsafe('2026-10-25T02:10:00Z'))
	function boardingPlatform(departs: string, booked: string) {
		const answer = Schema.decodeSync(Schema.fromJsonString(Italo.fromItalo))(
			`{"IsEmpty":false,"TrainSchedule":{"Distruption":{"DelayAmount":0,"Warning":false},"StazionePartenza":{"ActualArrivalPlatform":"3","ActualArrivalTime":null,"ActualDepartureTime":null,"EstimatedArrivalTime":null,"EstimatedDepartureTime":"${departs}","LocationDescription":"Milano Centrale"},"StazioniFerme":[],"StazioniNonFerme":[{"ActualArrivalPlatform":null,"ActualArrivalTime":null,"ActualDepartureTime":null,"EstimatedArrivalTime":"03:10","EstimatedDepartureTime":null,"LocationDescription":"Roma Termini"}]}}`
		)
		const leg = train('Italo', 'Milano Centrale', DateTime.toEpochMillis(DateTime.makeUnsafe(booked)), arrives)
		return Option.flatMap(
			italoTracking(answer, leg, DateTime.makeUnsafe('2026-10-24T22:00:00Z')),
			Struct.get('departureGate')
		)
	}
	// 01:50 is shown once, so the boarding call is found.
	assert.deepStrictEqual(boardingPlatform('01:50', '2026-10-24T23:50:00Z'), Option.some('3'))
	// 02:30 is shown twice, so it is taken for neither moment.
	assert.deepStrictEqual(boardingPlatform('02:30', '2026-10-25T00:30:00Z'), Option.none())
	assert.deepStrictEqual(boardingPlatform('02:30', '2026-10-25T01:30:00Z'), Option.none())
})

it('reads a blank platform as none and an early run as on time', () => {
	const run = Schema.decodeSync(Schema.fromJsonString(TrenitaliaRun.fromTrenitalia))(
		`{"fermate":[${Array.join(
			[
				call('MILANO ROGOREDO', 'null', `${rome(5, 20)}`, '  '),
				call('BOLOGNA C.LE/AV', `${rome(6, 24)}`, `${rome(6, 27)}`, '12')
			],
			','
		)}],"provvedimento":0,"ritardo":-3}`
	)
	assert.deepStrictEqual(
		Option.map(
			trenitaliaTracking(run, train('Trenitalia', 'Rogoredo', rome(5, 20), rome(6, 24)), 'key', NOW),
			found => [found.departureGate, found.arrivalEstimated]
		),
		Option.some([Option.none(), Option.some(DateTime.makeUnsafe(rome(6, 24)))])
	)
})

it.effect(
	'isolates unreadable runs while keeping a unique dated match and refusing ambiguity',
	Effect.fnUntraced(function* () {
		const ticket = train('Trenitalia', 'Rogoredo', rome(5, 20), rome(6, 24))
		const today = `9505|9505-S1-${MIDNIGHT}`
		const answer = `9505|9505-S2-${rome(-24, 0)}\n9505|broken\n9505|9505-S3-${rome(-48, 0)}\n${today}\r\n${today}`
		const live = yield* lookupTrenitalia(ticket, NOW, answer, origin =>
			origin === 'S2' ? Effect.fail('expired') : Effect.succeed(RUN)
		)
		assert.deepStrictEqual(Option.map(live, Struct.get('departureGate')), Option.some(Option.some('8')))
		assert.deepStrictEqual(yield* lookupTrenitalia(ticket, NOW, answer, () => Effect.succeed(RUN)), Option.none())
		assert.strictEqual(
			yield* Effect.flip(lookupTrenitalia(ticket, NOW, answer, () => Effect.fail('offline'))),
			'offline'
		)
	})
)
