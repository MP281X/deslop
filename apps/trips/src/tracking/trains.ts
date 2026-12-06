import {Array, Boolean, DateTime, Duration, Function, Number, Option, Schema, String, pipe} from 'effect'

import {ProviderFlightId} from '#flights/contract.ts'
import type {Flight, FlightTracking} from '#flights/contract.ts'
import {arrivalOf, cancelledOf, localDate} from '#flights/shared.ts'

const ROME = 'Europe/Rome'

// ViaggiaTreno answers a normal browser and refuses the rest.
export const BROWSER =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

export const VIAGGIATRENO = 'http://www.viaggiatreno.it/infomobilita/resteasy/viaggiatreno'

type Millis = typeof Millis.Type
const Millis = Schema.NullOr(Schema.Finite)

type Text = typeof Text.Type
const Text = Schema.NullOr(Schema.String)

// ViaggiaTreno's run of one train from one origin on one day: its calls in order, each with times as Unix milliseconds.
type Call = typeof Call.Type
const Call = Schema.Struct({
	actualFermataType: Schema.Finite,
	arrivo_teorico: Millis,
	arrivoReale: Millis,
	binarioEffettivoPartenzaDescrizione: Text,
	binarioProgrammatoPartenzaDescrizione: Text,
	partenza_teorica: Millis,
	partenzaReale: Millis,
	stazione: Schema.String
})

export type Run = typeof Run.Type
export const Run = Schema.Struct({fermate: Schema.Array(Call), provvedimento: Schema.Finite, ritardo: Millis})

// Italo in Viaggio: the train running now under a number, its times as local "HH:mm".
type ItaloCall = typeof ItaloCall.Type
const ItaloCall = Schema.Struct({
	ActualArrivalPlatform: Text,
	ActualArrivalTime: Text,
	ActualDepartureTime: Text,
	EstimatedArrivalTime: Text,
	EstimatedDepartureTime: Text,
	LocationDescription: Schema.String
})

export type Italo = typeof Italo.Type
export const Italo = Schema.Struct({
	IsEmpty: Schema.Boolean,
	TrainSchedule: Schema.NullOr(
		Schema.Struct({
			Distruption: Schema.Struct({DelayAmount: Schema.Finite, Warning: Schema.Boolean}),
			StazionePartenza: ItaloCall,
			StazioniFerme: Schema.Array(ItaloCall),
			StazioniNonFerme: Schema.Array(ItaloCall)
		})
	)
})

// "Firenze S.M.N." and "FIRENZE S. M. N." are one station.
function stationKey(name: string) {
	return String.replaceAll(String.toUpperCase(name), /[^A-Z]/gu, '')
}

function at(millis: number | null) {
	return Option.map(Option.fromNullishOr(millis), DateTime.makeUnsafe)
}

function minutes(span: number) {
	return Duration.minutes(Number.max(0, span))
}

// Where a train stands from what it did: it left once it departed and arrived once it got in.
function stateOf(departed: Option.Option<DateTime.Utc>, arrived: Option.Option<DateTime.Utc>) {
	if (Option.isSome(arrived)) return 'arrived'
	if (Option.isSome(departed)) return 'airborne'
	return 'scheduled'
}

// A booked time moved by the train's delay.
function delayed(millis: number | null, late: Duration.Duration) {
	return Option.map(at(millis), time => DateTime.addDuration(time, late))
}

// The booked leg in one dated run, when the run holds both of its stations in order at the booked departure: the boarding and alighting calls and those between.
export function trenitaliaTracking(run: Run, train: Flight, key: string, now: DateTime.Utc) {
	const late = minutes(run.ritardo ?? 0)
	return pipe(
		Array.findFirstIndex(
			run.fermate,
			call =>
				stationKey(call.stazione) === stationKey(train.from.name) &&
				call.partenza_teorica !== null &&
				Math.abs(call.partenza_teorica - DateTime.toEpochMillis(train.departs)) < 60_000
		),
		Option.flatMap(from =>
			pipe(
				run.fermate,
				Array.findFirstIndex((call, index) => index > from && stationKey(call.stazione) === stationKey(train.to.name)),
				Option.map(to => ({from, to}))
			)
		),
		Option.flatMap(ends =>
			Option.all({
				board: Array.get(run.fermate, ends.from),
				calls: Option.some(pipe(run.fermate, Array.take(ends.to), Array.drop(ends.from + 1))),
				off: Array.get(run.fermate, ends.to)
			})
		),
		Option.map(leg => {
			const planned = Option.fromNullishOr(leg.board.binarioProgrammatoPartenzaDescrizione)
			const posted = Option.fromNullishOr(leg.board.binarioEffettivoPartenzaDescrizione)
			const departed = at(leg.board.partenzaReale)
			const arrived = at(leg.off.arrivoReale)
			return {
				aircraft: Option.none(),
				arrivalActual: arrived,
				arrivalEstimated: delayed(leg.off.arrivo_teorico, late),
				checkedAt: now,
				departureActual: departed,
				departureEstimated: Option.filter(delayed(leg.board.partenza_teorica, late), () => Option.isNone(departed)),
				departureGate: posted,
				departureTerminal: Option.none(),
				previousGate: Option.filter(planned, before => Option.isSome(posted) && !Option.contains(posted, before)),
				providerId: Option.some(ProviderFlightId.make(key)),
				// Only the operator's own word cancels a train: the whole run, or its stop at the boarding station.
				state: Boolean.match(run.provvedimento === 1 || leg.board.actualFermataType === 3, {
					onFalse: () => stateOf(departed, arrived),
					onTrue: Function.constant('cancelled' as const)
				}),
				// "TORINO PORTA NUOVA" as Torino Porta Nuova.
				stops: Array.getSomes(
					Array.map(leg.calls, call =>
						pipe(
							at(call.arrivoReale),
							Option.orElse(() => delayed(call.arrivo_teorico, late)),
							Option.map(when => ({
								at: when,
								name: pipe(
									String.toLowerCase(call.stazione),
									String.split(' '),
									Array.map(String.capitalize),
									Array.join(' ')
								)
							}))
						)
					)
				),
				takeoffActual: departed
			} satisfies FlightTracking
		})
	)
}

// An Italo clock on the booked day, the next day when it reads more than twelve hours before the departure.
function italoAt(clock: string | null, train: Flight) {
	return pipe(
		Option.fromNullishOr(clock),
		Option.flatMap(found =>
			DateTime.makeZoned(`${DateTime.formatIsoDateUtc(localDate(train.departs, ROME))}T${found}`, {
				adjustForTimeZone: true,
				timeZone: ROME
			})
		),
		Option.map(DateTime.toUtc),
		Option.map(utc =>
			pipe(
				utc,
				DateTime.isLessThan(DateTime.subtractDuration(train.departs, Duration.hours(12))),
				Boolean.match({onFalse: () => utc, onTrue: () => DateTime.addDuration(utc, Duration.days(1))})
			)
		)
	)
}

// Italo's train running now applied to the booked leg, on its stops that match the booked times; no information, or information not updated, says nothing about the train, least of all that it is cancelled.
export function italoTracking(answer: Italo, train: Flight, now: DateTime.Utc) {
	return pipe(
		Option.fromNullishOr(answer.TrainSchedule),
		Option.filter(schedule => !answer.IsEmpty && !schedule.Distruption.Warning),
		Option.flatMap(schedule => {
			const passed = [schedule.StazionePartenza, ...schedule.StazioniFerme]
			const calls = [...passed, ...schedule.StazioniNonFerme]
			const board = pipe(
				calls,
				Array.findFirst(call => stationKey(call.LocationDescription) === stationKey(train.from.name)),
				Option.filter(call =>
					Option.exists(italoAt(call.EstimatedDepartureTime, train), time => DateTime.Equivalence(time, train.departs))
				)
			)
			const off = pipe(
				calls,
				Array.findFirst(call => stationKey(call.LocationDescription) === stationKey(train.to.name)),
				Option.filter(call =>
					Option.exists(italoAt(call.EstimatedArrivalTime, train), time => DateTime.Equivalence(time, train.arrives))
				)
			)
			if (Option.isNone(board) && Option.isNone(off)) return Option.none<FlightTracking>()
			const late = minutes(schedule.Distruption.DelayAmount)
			const departed = Option.flatMap(board, call => italoAt(call.ActualDepartureTime, train))
			const arrived = pipe(
				off,
				Option.filter(call => Array.contains(passed, call)),
				Option.flatMap(call => italoAt(call.ActualArrivalTime, train))
			)
			return Option.some({
				aircraft: Option.none(),
				arrivalActual: arrived,
				arrivalEstimated: pipe(
					train.arrives,
					DateTime.addDuration(late),
					Option.liftPredicate(() => Option.isSome(off) && Option.isNone(arrived))
				),
				checkedAt: now,
				departureActual: departed,
				departureEstimated: pipe(
					train.departs,
					DateTime.addDuration(late),
					Option.liftPredicate(() => Option.isSome(board) && Option.isNone(departed))
				),
				departureGate: Option.flatMap(board, call => Option.fromNullishOr(call.ActualArrivalPlatform)),
				departureTerminal: Option.none(),
				previousGate: Option.none(),
				providerId: Option.none(),
				state: stateOf(departed, arrived),
				takeoffActual: departed
			} satisfies FlightTracking)
		})
	)
}

// A train is followed on its travel day only, from three hours before it leaves to half an hour after it arrives.
export function followed(train: Flight, now: DateTime.Utc) {
	return (
		train.mode === 'train' &&
		!cancelledOf(train) &&
		DateTime.between(now, {
			maximum: DateTime.addDuration(arrivalOf(train), Duration.minutes(30)),
			minimum: DateTime.subtractDuration(train.departs, Duration.hours(3))
		})
	)
}
