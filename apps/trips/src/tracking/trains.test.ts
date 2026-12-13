import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Schema, Struct} from 'effect'

import {Italo, Run, italoTracking, trenitaliaTracking} from './trains.ts'

import {Flight, FlightId, Place} from '#flights/contract.ts'

// Rome's midnight on 6 Dec 2026, the day ViaggiaTreno keys FR 9505 by.
const MIDNIGHT = 1_796_511_600_000
const MINUTE = 60_000

function call(stazione: string, arrives: string, departs: string, platform: string) {
	return `{"actualFermataType":0,"arrivo_teorico":${arrives},"arrivoReale":null,"binarioEffettivoPartenzaDescrizione":"${platform}","binarioProgrammatoPartenzaDescrizione":"${platform}","partenza_teorica":${departs},"partenzaReale":null,"stazione":"${stazione}"}`
}

function rome(hours: number, minutes: number) {
	return MIDNIGHT + (hours * 60 + minutes) * MINUTE
}

// FR 9505 on 6 Dec 2026 as ViaggiaTreno spells it.
const RUN = Schema.decodeSync(Schema.fromJsonString(Run))(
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
	return Flight.make({
		airline,
		airlineCode: 'FR',
		arrives: DateTime.makeUnsafe(arrives),
		boardingAt: Option.none(),
		departs: DateTime.makeUnsafe(departs),
		from: Schema.decodeSync(Place)({city: 'Milano', code: 'MI', name: from, timeZone: 'Europe/Rome'}),
		id: FlightId.make('7f0c8f8e-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
		live: Option.none(),
		mode: 'train',
		number: '9505',
		to: Schema.decodeSync(Place)({city: 'Bologna', code: 'BO', name: 'Bologna Centrale', timeZone: 'Europe/Rome'}),
		travellers: []
	})
}

const NOW = DateTime.makeUnsafe(rome(3, 0))

it('finds a booked leg at its booked minutes however the ticket spells its stations', () => {
	const live = trenitaliaTracking(RUN, train('Trenitalia', 'Rogoredo', rome(5, 20), rome(6, 24)), 'key', NOW)
	assert.deepStrictEqual(
		Option.map(live, found => [found.departureGate, Option.map(found.stops, Array.map(Struct.get('name')))]),
		Option.some([Option.some('8'), Option.some(['Reggio Emilia Av Mediopadana'])])
	)
})

it('says nothing of a run that does not call at the booked minutes', () => {
	const live = trenitaliaTracking(RUN, train('Trenitalia', 'Milano Centrale', rome(5, 11), rome(6, 24)), 'key', NOW)
	assert.isTrue(Option.isNone(live))
})

it('applies Italo to the leg at its timetable clocks, not its station names', () => {
	const answer = Schema.decodeSync(Schema.fromJsonString(Italo))(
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

function previous(before: string, after: string) {
	const run = {
		...RUN,
		fermate: Array.map(RUN.fermate, stop => ({
			...stop,
			binarioEffettivoPartenzaDescrizione: Option.some(after),
			binarioProgrammatoPartenzaDescrizione: Option.some(before)
		}))
	}
	return Option.map(
		trenitaliaTracking(run, train('Trenitalia', 'Milano Centrale', rome(5, 10), rome(6, 24)), 'key', NOW),
		found => found.previousGate
	)
}

it('normalizes a whole Roman numeral and retains platform suffix changes', () => {
	assert.deepStrictEqual(previous('IV', '4'), Option.some(Option.none()))
	assert.deepStrictEqual(previous('1A', '1'), Option.some(Option.some('1A')))
})
