import {
	Array,
	DateTime,
	Duration,
	Effect,
	Function,
	Number,
	Option,
	Schema,
	SchemaGetter,
	String,
	Struct,
	pipe
} from 'effect'

import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {RideTracking, nonBlank} from '#rides/contract.ts'
import type {Ride} from '#rides/contract.ts'
import {arrivalOf, cancelledOf, localDate, wallTime} from '#rides/shared.ts'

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

// ViaggiaTreno's instants as Unix milliseconds, null until known.
export const Clock = Schema.OptionFromNullOr(DateTimeUtcFromFiniteMillis)

export const TrainText = nonBlank(Schema.OptionFromNullOr(Schema.String))

// Minutes late, early as on time.
export const Late = pipe(
	Schema.Finite,
	Schema.decodeTo(Schema.Duration, {
		decode: SchemaGetter.transform(minutes => Duration.minutes(Number.max(0, minutes))),
		encode: SchemaGetter.transform(Duration.toMinutes)
	})
)

// One call of a ViaggiaTreno run: its timetable and actual instants, and the platform it shows against the one it planned.
export class TrenitaliaCall extends Schema.Class<TrenitaliaCall, {readonly brand: unique symbol}>(
	'trips/TrenitaliaCall'
)({
	arrival: Clock,
	arrived: Clock,
	departed: Clock,
	departure: Clock,
	kind: Schema.Finite,
	plannedPlatform: TrainText,
	platform: TrainText,
	station: Schema.String
}) {
	static readonly fromTrenitalia = TrenitaliaCall.pipe(
		Schema.encodeKeys({
			arrival: 'arrivo_teorico',
			arrived: 'arrivoReale',
			departed: 'partenzaReale',
			departure: 'partenza_teorica',
			kind: 'actualFermataType',
			plannedPlatform: 'binarioProgrammatoPartenzaDescrizione',
			platform: 'binarioEffettivoPartenzaDescrizione',
			station: 'stazione'
		})
	)

	// The operator dropped this call.
	static cancelled(call: TrenitaliaCall) {
		return call.kind === 3
	}
}

// ViaggiaTreno's run of one train from one origin on one day: its calls in order and how late it runs.
export class TrenitaliaRun extends Schema.Class<TrenitaliaRun, {readonly brand: unique symbol}>('trips/TrenitaliaRun')({
	calls: Schema.Array(TrenitaliaCall.fromTrenitalia),
	late: Schema.OptionFromNullOr(Late),
	measure: Schema.Finite
}) {
	static readonly key = Schema.TemplateLiteralParser([
		Schema.String.check(Schema.isPattern(/^\d+$/u)),
		'-',
		Schema.String.check(Schema.isPattern(/^[A-Za-z0-9]+$/u)),
		'-',
		pipe(
			Schema.String.check(Schema.isPattern(/^\d{13}$/u)),
			Schema.decodeTo(Schema.FiniteFromString),
			Schema.decodeTo(DateTimeUtcFromFiniteMillis)
		)
	])
	static readonly fromTrenitalia = TrenitaliaRun.pipe(
		Schema.encodeKeys({calls: 'fermate', late: 'ritardo', measure: 'provvedimento'})
	)

	// The operator cancelled the whole run.
	static cancelled(run: TrenitaliaRun) {
		return run.measure === 1
	}
}

// One call of the train Italo runs now under a number, its clocks as local "HH:mm".
class ItaloCall extends Schema.Class<ItaloCall, {readonly brand: unique symbol}>('trips/ItaloCall')({
	arrival: TrainText,
	arrived: TrainText,
	departed: TrainText,
	departure: TrainText,
	platform: TrainText,
	station: Schema.String
}) {
	static readonly fromItalo = ItaloCall.pipe(
		Schema.encodeKeys({
			arrival: 'EstimatedArrivalTime',
			arrived: 'ActualArrivalTime',
			departed: 'ActualDepartureTime',
			departure: 'EstimatedDepartureTime',
			platform: 'ActualArrivalPlatform',
			station: 'LocationDescription'
		})
	)
}

class ItaloDisruption extends Schema.Class<ItaloDisruption, {readonly brand: unique symbol}>('trips/ItaloDisruption')({
	late: Late,
	warning: Schema.Boolean
}) {
	static readonly fromItalo = ItaloDisruption.pipe(Schema.encodeKeys({late: 'DelayAmount', warning: 'Warning'}))
}

// Italo's timetable for the train: its origin, the calls it made and those ahead.
class ItaloSchedule extends Schema.Class<ItaloSchedule, {readonly brand: unique symbol}>('trips/ItaloSchedule')({
	ahead: Schema.Array(ItaloCall.fromItalo),
	disruption: ItaloDisruption.fromItalo,
	made: Schema.Array(ItaloCall.fromItalo),
	origin: ItaloCall.fromItalo
}) {
	static readonly fromItalo = ItaloSchedule.pipe(
		Schema.encodeKeys({
			ahead: 'StazioniNonFerme',
			disruption: 'Distruption',
			made: 'StazioniFerme',
			origin: 'StazionePartenza'
		})
	)
}

// What Italo in Viaggio answers for a train number; an empty answer knows nothing of the train.
export class Italo extends Schema.Class<Italo, {readonly brand: unique symbol}>('trips/Italo')({
	empty: Schema.Boolean,
	schedule: Schema.OptionFromNullOr(ItaloSchedule.fromItalo)
}) {
	static readonly fromItalo = Italo.pipe(Schema.encodeKeys({empty: 'IsEmpty', schedule: 'TrainSchedule'}))
}

// A call is the booked station when the operator's own timetable has the train there at the booked minute: no two calls of one run share a minute, and a ticket's spelling, "Bologna Centrale" for "BOLOGNA C.LE/AV", is never compared.
function atMinute(found: Option.Option<DateTime.Utc>, booked: DateTime.Utc) {
	return Option.exists(found, time => Math.abs(DateTime.toEpochMillis(time) - DateTime.toEpochMillis(booked)) < 60_000)
}

// Where a train stands from what it did: it arrived once it got in, or was seen leaving there or further on, and left once it departed or was seen at a later stop, since an operator can miss a departure.
function stateOf(options: {readonly left: boolean; readonly over: boolean}) {
	if (options.over) return 'arrived'
	if (options.left) return 'airborne'
	return 'scheduled'
}

function platform(value: Option.Option<string>) {
	return Option.map(value, raw => {
		const label = String.toUpperCase(raw)
		return pipe(
			ROMAN,
			Array.findFirstIndex(numeral => numeral === label),
			Option.match({onNone: () => label, onSome: index => `${Number.increment(index)}`})
		)
	})
}

// Prefer an observed move over the printed timetable. Keep the warning on subsequent identical reports.
function previousPlatform(train: Ride, current: Option.Option<string>, planned: Option.Option<string>) {
	const observed = platform(Option.flatMap(train.live, Struct.get('departureGate')))
	const previous = platform(Option.flatMap(train.live, Struct.get('previousGate')))
	return Option.flatMap(current, now =>
		Option.firstSomeOf([
			Option.filter(observed, old => old !== now),
			Option.filter(previous, old => old !== now),
			Option.filter(platform(planned), old => old !== now)
		])
	)
}

// Only the operator's own word cancels a train: the whole run, or its stop at the boarding station. One that drops the booked destination still runs, but not to there.
function trenitaliaState(
	run: TrenitaliaRun,
	leg: {readonly board: TrenitaliaCall; readonly left: boolean; readonly off: TrenitaliaCall; readonly over: boolean}
) {
	if (TrenitaliaRun.cancelled(run) || TrenitaliaCall.cancelled(leg.board)) return 'cancelled'
	if (TrenitaliaCall.cancelled(leg.off)) return 'diverted'
	return stateOf(leg)
}

// The booked leg in one dated run, when the run calls at the booked departure and later at the booked arrival: its boarding and alighting calls.
export function trenitaliaTracking(run: TrenitaliaRun, train: Ride, now: DateTime.Utc) {
	const late = Option.getOrElse(run.late, Function.constant(Duration.zero))
	// Whether it was seen at this call or a later one.
	function seenFrom(index: number) {
		return pipe(
			run.calls,
			Array.drop(index),
			Array.some(call => Option.isSome(call.arrived) || Option.isSome(call.departed))
		)
	}
	return pipe(
		Array.findFirstIndex(run.calls, call => atMinute(call.departure, train.departs)),
		Option.flatMap(from =>
			pipe(
				run.calls,
				Array.findFirstIndex((call, index) => index > from && atMinute(call.arrival, train.arrives)),
				Option.map(to => ({from, to}))
			)
		),
		Option.flatMap(ends =>
			Option.all({
				board: Array.get(run.calls, ends.from),
				off: Array.get(run.calls, ends.to),
				over: Option.some(seenFrom(ends.to)),
				seen: Option.some(seenFrom(Number.increment(ends.from)))
			})
		),
		Option.map(leg => {
			const due = Option.map(leg.board.departure, DateTime.addDuration(late))
			// An operator can miss a departure: seen further on, it left as it was due.
			const departed = Option.orElse(leg.board.departed, () => Option.filter(due, () => leg.seen))
			const departureGate = platform(leg.board.platform)
			return RideTracking.make({
				arrivalActual: leg.off.arrived,
				arrivalEstimated: Option.map(leg.off.arrival, DateTime.addDuration(late)),
				checkedAt: now,
				departureActual: departed,
				departureEstimated: Option.filter(due, () => Option.isNone(departed)),
				departureGate,
				previousGate: previousPlatform(train, departureGate, leg.board.plannedPlatform),
				state: trenitaliaState(run, {...leg, left: Option.isSome(departed)})
			})
		})
	)
}

// A train can start the night before boarding. Match the actual stops after narrowing the operator's dated runs.
export const lookupTrenitalia = Effect.fn('Trains.lookupTrenitalia')(function* <E, R>(
	train: Ride,
	now: DateTime.Utc,
	answer: string,
	read: (origin: string, day: number) => Effect.Effect<TrenitaliaRun, E, R>
) {
	const booked = localDate(train.departs, ROME)
	const window = {maximum: booked, minimum: DateTime.subtractDuration(booked, Duration.days(1))}
	const [answers, failures] = yield* pipe(
		answer,
		String.split('\n'),
		Array.map(line => pipe(line, String.split('|'), Array.get(1))),
		Array.getSomes,
		Array.map(String.trim),
		Array.dedupe,
		Array.map(key =>
			pipe(
				Schema.decodeUnknownOption(TrenitaliaRun.key)(key),
				Option.filter(parts => parts[0] === train.number && DateTime.between(localDate(parts[4], ROME), window)),
				Option.map(parts => ({day: DateTime.toEpochMillis(parts[4]), origin: parts[2]}))
			)
		),
		Array.getSomes,
		Effect.partition(
			candidate => Effect.map(read(candidate.origin, candidate.day), run => trenitaliaTracking(run, train, now)),
			{concurrency: 1}
		)
	)
	const found = Array.getSomes(answers)
	if (Array.isReadonlyArrayEmpty(found) && Array.isReadonlyArrayNonEmpty(failures)) {
		return yield* Effect.fail(failures[0])
	}
	return Option.filter(Array.head(found), () => found.length === 1)
})

// An Italo clock on the day that puts it between six hours before the departure and eighteen after, so a train leaving around midnight keeps its night and a late arrival its day; a clock Rome skips or shows twice on that day says nothing.
function italoAt(clock: Option.Option<string>, train: Ride) {
	const booked = localDate(train.departs, ROME)
	return Option.flatMap(clock, found => {
		const days = Option.match(
			DateTime.makeZoned(`${DateTime.formatIsoDateUtc(booked)}T${found}`, {adjustForTimeZone: true, timeZone: ROME}),
			{
				onNone: Function.constant(0),
				onSome: at =>
					pipe(at, DateTime.distance(DateTime.add(train.departs, {hours: 6})), Duration.toDays, Number.round(0))
			}
		)
		return wallTime(`${DateTime.formatIsoDateUtc(DateTime.add(booked, {days}))}T${found}`, ROME)
	})
}

// Italo's train running now applied to the booked leg, at its calls at the booked times; no information, or information not updated, says nothing about the train, least of all that it is cancelled.
export function italoTracking(answer: Italo, train: Ride, now: DateTime.Utc) {
	return pipe(
		answer.schedule,
		Option.filter(schedule => !answer.empty && !schedule.disruption.warning),
		Option.flatMap(schedule => {
			const passed = [schedule.origin, ...schedule.made]
			const calls = [...passed, ...schedule.ahead]
			// Italo's "Estimated" clocks are its timetable's.
			const from = Array.findFirstIndex(calls, call => atMinute(italoAt(call.departure, train), train.departs))
			const board = Option.flatMap(from, index => Array.get(calls, index))
			const off = Array.findFirst(calls, call => atMinute(italoAt(call.arrival, train), train.arrives))
			if (Option.isNone(board) && Option.isNone(off)) return Option.none<RideTracking>()
			const departureGate = platform(Option.flatMap(board, Struct.get('platform')))
			const departed = Option.flatMap(board, call => italoAt(call.departed, train))
			const arrived = pipe(
				off,
				Option.filter(call => Array.contains(passed, call)),
				Option.flatMap(call => italoAt(call.arrived, train))
			)
			// When it was seen at the booked stop, or further on.
			const ended = pipe(
				passed,
				Array.dropWhile(call => !Option.contains(off, call)),
				Array.flatMap(call => [italoAt(call.arrived, train), italoAt(call.departed, train)])
			)
			// When it reached the stops after the boarding one.
			const reached = Option.match(from, {
				onNone: () => [],
				onSome: index =>
					pipe(
						passed,
						Array.drop(Number.increment(index)),
						Array.map(call => italoAt(call.arrived, train))
					)
			})
			// Italo names no day: a run that did something later than now is another day's, with that day's platform and delay. Its clocks leave the seconds out.
			const latest = DateTime.addDuration(now, Duration.minutes(1))
			if (Array.some(Array.getSomes([departed, ...ended, ...reached]), DateTime.isGreaterThan(latest))) {
				return Option.none<RideTracking>()
			}
			return Option.some(
				RideTracking.make({
					arrivalActual: arrived,
					arrivalEstimated: pipe(
						train.arrives,
						DateTime.addDuration(schedule.disruption.late),
						Option.liftPredicate(() => Option.isSome(off) && Option.isNone(arrived))
					),
					checkedAt: now,
					departureActual: departed,
					departureEstimated: pipe(
						train.departs,
						DateTime.addDuration(schedule.disruption.late),
						Option.liftPredicate(() => Option.isSome(board) && Option.isNone(departed))
					),
					departureGate,
					previousGate: previousPlatform(train, departureGate, Option.none()),
					state: stateOf({
						left: Array.some([departed, ...reached], Option.isSome),
						over: Array.some(ended, Option.isSome)
					})
				})
			)
		})
	)
}

// A train is followed on its travel day only, from three hours before it leaves to half an hour after it arrives.
export function followed(train: Ride, now: DateTime.Utc) {
	return (
		train.mode === 'train' &&
		!cancelledOf(train) &&
		DateTime.between(now, {
			maximum: DateTime.addDuration(arrivalOf(train), Duration.minutes(30)),
			minimum: DateTime.subtractDuration(train.departs, Duration.hours(3))
		})
	)
}
