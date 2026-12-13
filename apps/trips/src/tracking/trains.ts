import {Array, DateTime, Duration, Function, Number, Option, Schema, String, pipe} from 'effect'

import {ProviderFlightId} from '#flights/contract.ts'
import type {Flight, FlightTracking} from '#flights/contract.ts'
import {arrivalOf, cancelledOf, localDate, wallTime} from '#flights/shared.ts'

const ROME = 'Europe/Rome'
// Only whole platforms are numeric. A suffix such as 1A distinguishes a different platform.
const ROMAN = String.split(
	'I II III IV V VI VII VIII IX X XI XII XIII XIV XV XVI XVII XVIII XIX XX XXI XXII XXIII XXIV XXV XXVI XXVII XXVIII XXIX XXX',
	' '
)

// ViaggiaTreno answers a normal browser and refuses the rest.
export const BROWSER =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

export const VIAGGIATRENO = 'http://www.viaggiatreno.it/infomobilita/resteasy/viaggiatreno'

type Millis = typeof Millis.Type
const Millis = Schema.OptionFromNullOr(Schema.Finite)

type Text = typeof Text.Type
const Text = Schema.OptionFromNullOr(Schema.String)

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
	TrainSchedule: Schema.OptionFromNullOr(
		Schema.Struct({
			Distruption: Schema.Struct({DelayAmount: Schema.Finite, Warning: Schema.Boolean}),
			StazionePartenza: ItaloCall,
			StazioniFerme: Schema.Array(ItaloCall),
			StazioniNonFerme: Schema.Array(ItaloCall)
		})
	)
})

// A call is the booked station when the operator's own timetable has the train there at the booked minute: no two calls of one run share a minute, and a ticket's spelling, "Bologna Centrale" for "BOLOGNA C.LE/AV", is never compared.
function atMinute(found: Option.Option<DateTime.Utc>, booked: DateTime.Utc) {
	return Option.exists(found, time => Math.abs(DateTime.toEpochMillis(time) - DateTime.toEpochMillis(booked)) < 60_000)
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
function delayed(millis: Millis, late: Duration.Duration) {
	return Option.map(millis, time => DateTime.addDuration(DateTime.makeUnsafe(time), late))
}

function platform(value: Text) {
	return Option.map(value, raw => {
		const label = pipe(raw, String.trim, String.toUpperCase)
		return pipe(
			ROMAN,
			Array.findFirstIndex(numeral => numeral === label),
			Option.match({onNone: () => label, onSome: index => `${index + 1}`})
		)
	})
}

// Prefer an observed move over the printed timetable. Keep the warning on subsequent identical reports.
function previousPlatform(train: Flight, current: Text, planned: Text) {
	const observed = platform(Option.flatMap(train.live, report => report.departureGate))
	const previous = platform(Option.flatMap(train.live, report => report.previousGate))
	return Option.flatMap(current, now =>
		Option.firstSomeOf([
			Option.filter(observed, old => old !== now),
			Option.filter(previous, old => old !== now),
			Option.filter(platform(planned), old => old !== now)
		])
	)
}

// The booked leg in one dated run, when the run calls at the booked departure and later at the booked arrival: the boarding and alighting calls and those between.
export function trenitaliaTracking(run: Run, train: Flight, key: string, now: DateTime.Utc) {
	const late = minutes(Option.getOrElse(run.ritardo, Function.constant(0)))
	return pipe(
		Array.findFirstIndex(run.fermate, call =>
			atMinute(Option.map(call.partenza_teorica, DateTime.makeUnsafe), train.departs)
		),
		Option.flatMap(from =>
			pipe(
				run.fermate,
				Array.findFirstIndex(
					(call, index) => index > from && atMinute(Option.map(call.arrivo_teorico, DateTime.makeUnsafe), train.arrives)
				),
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
			const departed = Option.map(leg.board.partenzaReale, DateTime.makeUnsafe)
			const arrived = Option.map(leg.off.arrivoReale, DateTime.makeUnsafe)
			const departureGate = platform(leg.board.binarioEffettivoPartenzaDescrizione)
			return {
				aircraft: Option.none(),
				arrivalActual: arrived,
				arrivalEstimated: delayed(leg.off.arrivo_teorico, late),
				checkedAt: now,
				departureActual: departed,
				departureEstimated: Option.filter(delayed(leg.board.partenza_teorica, late), () => Option.isNone(departed)),
				departureGate,
				departureTerminal: Option.none(),
				previousGate: previousPlatform(train, departureGate, leg.board.binarioProgrammatoPartenzaDescrizione),
				providerId: Option.some(ProviderFlightId.make(key)),
				// Only the operator's own word cancels a train: the whole run, or its stop at the boarding station.
				state:
					run.provvedimento === 1 || leg.board.actualFermataType === 3
						? ('cancelled' as const)
						: stateOf(departed, arrived),
				// "TORINO PORTA NUOVA" as Torino Porta Nuova.
				stops: Option.some(
					Array.getSomes(
						Array.map(leg.calls, call =>
							pipe(
								Option.map(call.arrivoReale, DateTime.makeUnsafe),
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
					)
				),
				takeoffActual: departed
			} satisfies FlightTracking
		})
	)
}

// An Italo clock on the booked day, the next day when it reads more than twelve hours before the departure; a clock Rome skips or shows twice on that day says nothing.
function italoAt(clock: Text, train: Flight) {
	const booked = localDate(train.departs, ROME)
	return Option.flatMap(clock, found => {
		const day = Option.exists(
			DateTime.makeZoned(`${DateTime.formatIsoDateUtc(booked)}T${found}`, {adjustForTimeZone: true, timeZone: ROME}),
			at => DateTime.isLessThan(at, DateTime.subtractDuration(train.departs, Duration.hours(12)))
		)
			? DateTime.addDuration(booked, Duration.days(1))
			: booked
		return wallTime(`${DateTime.formatIsoDateUtc(day)}T${found}`, ROME)
	})
}

// Italo's train running now applied to the booked leg, at its calls at the booked times; no information, or information not updated, says nothing about the train, least of all that it is cancelled.
export function italoTracking(answer: Italo, train: Flight, now: DateTime.Utc) {
	return pipe(
		answer.TrainSchedule,
		Option.filter(schedule => !answer.IsEmpty && !schedule.Distruption.Warning),
		Option.flatMap(schedule => {
			const passed = [schedule.StazionePartenza, ...schedule.StazioniFerme]
			const calls = [...passed, ...schedule.StazioniNonFerme]
			// Italo's "Estimated" clocks are its timetable's.
			const board = Array.findFirst(calls, call => atMinute(italoAt(call.EstimatedDepartureTime, train), train.departs))
			const off = Array.findFirst(calls, call => atMinute(italoAt(call.EstimatedArrivalTime, train), train.arrives))
			if (Option.isNone(board) && Option.isNone(off)) return Option.none<FlightTracking>()
			const late = minutes(schedule.Distruption.DelayAmount)
			const departureGate = platform(Option.flatMap(board, call => call.ActualArrivalPlatform))
			const stops = Array.getSomes(
				Array.map(calls, call =>
					pipe(
						italoAt(call.EstimatedArrivalTime, train),
						Option.filter(
							at =>
								DateTime.isGreaterThan(at, train.departs) &&
								DateTime.isLessThan(at, train.arrives) &&
								!Option.contains(board, call) &&
								!Option.contains(off, call)
						),
						Option.map(at => ({
							at: Option.getOrElse(
								italoAt(call.ActualArrivalTime, train),
								Function.constant(DateTime.addDuration(at, late))
							),
							name: call.LocationDescription
						}))
					)
				)
			)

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
				departureGate,
				departureTerminal: Option.none(),
				previousGate: previousPlatform(train, departureGate, Option.none()),
				providerId: Option.none(),
				state: stateOf(departed, arrived),
				stops: Option.liftPredicate(stops, Array.isArrayNonEmpty),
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
