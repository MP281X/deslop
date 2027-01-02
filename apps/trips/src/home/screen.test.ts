import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Function, Option, Schema, String, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'

import {dayLines, nextRides, tripLines} from './screen.ts'

import {itinerary} from '#itinerary/screen.ts'
import {lateWords} from '#itinerary/shared.ts'
import {tripsWidget} from '#itinerary/widget.ts'
import {markOf} from '#marks/shared.ts'
import {Ride, RideId, RideTracking, Place, Reservation} from '#rides/contract.ts'
import {afterArrival} from '#rides/shared.ts'

function at(time: string, day = 23) {
	return DateTime.makeUnsafe(`2026-11-${day}T${time}:00Z`)
}

const NOW = at('07:00')

const UDINE = Schema.decodeSync(Place)({city: 'Udine', name: 'Udine', timeZone: 'UTC'})
const MILANO = Schema.decodeSync(Place)({city: 'Milano', name: 'Milano Centrale', timeZone: 'UTC'})

function seated(coach = Option.none<string>(), seat = Option.none<string>()) {
	return Reservation.make({boardingPass: false, coach, seat, status: 'confirmed'})
}

function train(
	id: string,
	options: {
		readonly arrives: DateTime.Utc
		readonly departs: DateTime.Utc
		readonly from?: Place
		readonly live?: RideTracking
		readonly number: string
		readonly reservation?: Reservation
		readonly to?: Place
	}
) {
	return Ride.make({
		airline: 'Trenitalia',
		airlineCode: 'R',
		arrives: options.arrives,
		boardingAt: Option.none(),
		departs: options.departs,
		from: options.from ?? UDINE,
		id: RideId.make(`00000000-0000-4000-8000-${String.padStart(id, 12, '0')}`),
		live: Option.fromUndefinedOr(options.live),
		mode: 'train',
		number: options.number,
		reservation: options.reservation ?? seated(),
		to: options.to ?? MILANO
	})
}

// On board since 06:16, booked into Milano at 10:16 and running a minute late, from platform 6 in coach 8, seat 7B.
const ON_BOARD = train('1', {
	arrives: at('10:16'),
	departs: at('06:16'),
	live: Schema.decodeSync(RideTracking)({
		arrivalEstimated: DateTime.toEpochMillis(at('10:17')),
		checkedAt: DateTime.toEpochMillis(NOW),
		departureActual: DateTime.toEpochMillis(at('06:16')),
		departureGate: '6',
		gateCheckedAt: DateTime.toEpochMillis(NOW),
		state: 'departed',
		statusCheckedAt: DateTime.toEpochMillis(NOW)
	}),
	number: '9713',
	reservation: seated(Option.some('8'), Option.some('7B'))
})

// Sunday's train back, booked in coach 3, seat 12A, not yet reported.
const LATER = train('2', {
	arrives: at('20:40', 25),
	departs: at('17:05', 25),
	from: MILANO,
	number: '9541',
	reservation: seated(Option.some('3'), Option.some('12A')),
	to: UDINE
})

it('says lateness in whole minutes, or on time', () => {
	assert.deepStrictEqual(Array.map([0, -3, 1, 14], lateWords), [
		'On time',
		'On time',
		'1\u00A0min late',
		'14\u00A0min late'
	])
})

// Today's trip with a change: FR 9737 at 22:10, twelve minutes late and moved from platform 7 to 9, then RV 3522 from Verona.
const VERONA = Schema.decodeSync(Place)({city: 'Verona', name: 'Verona Porta Nuova', timeZone: 'UTC'})
function first(live: Partial<typeof RideTracking.Encoded> = {}) {
	const checked = live.checkedAt ?? DateTime.toEpochMillis(at('22:05'))
	return train('3', {
		arrives: at('23:22'),
		departs: at('22:10'),
		from: MILANO,
		live: Schema.decodeSync(RideTracking)({
			arrivalEstimated: DateTime.toEpochMillis(at('23:34')),
			checkedAt: checked,
			departureEstimated: DateTime.toEpochMillis(at('22:22')),
			departureGate: '9',
			gateCheckedAt: checked,
			previousGate: '7',
			state: 'scheduled',
			statusCheckedAt: checked,
			...live
		}),
		number: '9737',
		reservation: seated(Option.some('8'), Option.some('7B')),
		to: VERONA
	})
}

function second(state: RideTracking['state'] = 'scheduled') {
	const checked = DateTime.toEpochMillis(at('22:05'))
	return train('4', {
		arrives: at('01:40', 24),
		departs: at('23:42'),
		from: VERONA,
		live: Schema.decodeSync(RideTracking)({checkedAt: checked, state, statusCheckedAt: checked}),
		number: '3522',
		reservation: seated(Option.some('8'), Option.some('7B')),
		to: UDINE
	})
}

function next(rides: readonly Ride[], now: DateTime.Utc) {
	return Option.getOrThrow(nextRides(itinerary(rides, now), now))
}

const GONE = train('5', {arrives: at('11:00', 20), departs: at('09:00', 20), number: '9701'})

function leads(rides: readonly Ride[], now: DateTime.Utc) {
	return Option.map(itinerary(rides, now).next, Struct.get('id'))
}

// Rides written `A 09:00 10:15`, and one that will not run `A 09:00 10:15 cancelled`.
function written(...rides: readonly string[]) {
	return Array.map(rides, (ride, index) =>
		train(`${40 + index}`, {
			arrives: at(String.slice(ride, 8, 13)),
			departs: at(String.slice(ride, 2, 7)),
			number: String.slice(ride, 0, 1),
			...(String.endsWith(ride, 'cancelled') && {
				live: Schema.decodeSync(RideTracking)({checkedAt: DateTime.toEpochMillis(at('07:00')), state: 'cancelled'})
			})
		})
	)
}

// Every ride that leads and the minute it starts to, from eight to one, the same for the widget and the first ride of the chat that runs, or empty once every ride is over.
function leadsOver(rides: readonly Ride[]) {
	return pipe(
		Array.range(0, 300),
		Array.map(minute => {
			const now = DateTime.addDuration(at('08:00'), Duration.minutes(minute))
			const board = itinerary(rides, now)
			const link = tripsWidget(rides, now).link
			const chat = Option.match(board.next, {
				onNone: () => Option.isSome(nextRides(board, now)),
				onSome: leg =>
					Option.exists(
						nextRides(board, now),
						card =>
							Array.some(card, ride => ride.id === leg.id) &&
							!Array.some(card, ride => Option.isSome(ride.failed) && ride.over)
					)
			})
			assert.deepStrictEqual(
				[chat, link],
				Option.match(board.next, {
					onNone: () => [false, '/'],
					onSome: leg => (leg.past || afterArrival(leg.ride, now) ? [false, '/'] : [true, `/day/${leg.id}`])
				})
			)
			const tag = Option.match(board.next, {onNone: Function.constant('–'), onSome: leg => leg.ride.number})
			return `${inZone(DateTime.makeZonedUnsafe(now, {timeZone: 'UTC'}), 'minute')} ${tag}`
		}),
		Array.dedupeAdjacentWith((before, after) => String.slice(before, -2) === String.slice(after, -2))
	)
}

it('leads minute by minute with a cancelled ride until it would have arrived or another took its place, then with the next', () => {
	const cancelled = 'A 09:00 10:15 cancelled'
	const onward = 'B 10:35 12:00'
	assert.deepStrictEqual(
		[
			// The first, the middle one, a middle one over within the hour after an arrival, and the last.
			leadsOver(written(cancelled, onward)),
			leadsOver(written('Z 08:10 08:50', cancelled, onward)),
			leadsOver(written('Z 08:10 09:45', 'A 10:00 10:10 cancelled', onward)),
			leadsOver(written('Z 08:10 08:50', cancelled)),
			// Two in a row, the later one replaced or not, and no other.
			leadsOver(written(cancelled, 'C 09:30 10:45 cancelled', onward)),
			leadsOver(written(cancelled, 'C 10:20 10:30 cancelled', onward)),
			leadsOver(written(cancelled, 'B 10:35 12:00 cancelled')),
			// A replacement that leaves before it or after it, and a change already moving when it would have arrived.
			leadsOver(written('R 08:40 09:50', cancelled, onward)),
			leadsOver(written(cancelled, 'R 09:20 10:05', onward)),
			leadsOver(written(cancelled, 'B 10:10 12:00'))
		],
		[
			['08:00 A', '10:15 B'],
			['08:00 Z', '08:50 A', '10:15 B'],
			['08:00 Z', '09:45 A', '10:10 B'],
			['08:00 Z', '08:50 A', '10:15 –'],
			['08:00 A', '10:15 B'],
			['08:00 A', '10:15 C', '10:30 B'],
			['08:00 A', '10:15 B', '12:00 –'],
			['08:00 R', '09:50 B'],
			['08:00 R', '10:05 B'],
			['08:00 B']
		]
	)
})

it('leaves no ride selected once every trip is past, while keeping a just-ended ride for its hour', () => {
	const silent = train('8', {
		arrives: at('09:00'),
		departs: at('07:00'),
		live: Schema.decodeSync(RideTracking)({
			checkedAt: DateTime.toEpochMillis(at('07:30')),
			state: 'airborne',
			statusCheckedAt: DateTime.toEpochMillis(at('07:30'))
		}),
		number: '1'
	})
	// Still held within a train's 30-minute hold and within the hour after arrival.
	assert.deepStrictEqual(leads([silent], at('09:20')), Option.some(silent.id))
	assert.deepStrictEqual(leads([silent], at('09:50')), Option.some(silent.id))
	// Once past, Trips opens empty rather than selecting an old ride by default.
	assert.deepStrictEqual(leads([silent], at('21:00')), Option.none())
	assert.deepStrictEqual(leads([GONE, silent], at('21:00')), Option.none())
	assert.deepStrictEqual(leads([silent, LATER], at('21:00')), Option.some(LATER.id))
})

function placeOf(code: string, reservation = seated()) {
	const ride = train('9', {arrives: at('12:00'), departs: at('10:00'), number: '1', reservation})
	return Option.getOrElse(
		next([Ride.make({...Struct.pick(ride, Struct.keys(Ride.fields)), airlineCode: code})], NOW)[0]?.place ??
			Option.none(),
		Function.constant('')
	)
}

it('says any seat only on a regional train sold without one', () => {
	assert.deepStrictEqual(
		[
			placeOf('R'),
			placeOf('RV'),
			placeOf('FR'),
			placeOf('R', seated(Option.some('2'))),
			placeOf('R', seated(Option.none(), Option.some('4A')))
		],
		['Any seat', 'Any seat', '', 'Coach 2', 'Seat 4A']
	)
})

function words(said: Option.Option<{readonly text: string; readonly tone: Option.Option<string>}>) {
	return Option.match(said, {
		onNone: Function.constant(''),
		onSome: found => Array.join([found.text, ...Option.toArray(found.tone)], ', ')
	})
}

it('gives a chat the day the page opens, and says where to stand only while it holds', () => {
	const today = next([LATER, second(), first()], at('22:05'))
	assert.deepStrictEqual(
		Array.map(today, ride => [ride.id, words(ride.note)]),
		[
			[first().id, 'Platform 9, warning'],
			[second().id, '']
		]
	)
	const quiet = first({checkedAt: DateTime.toEpochMillis(at('21:40'))})
	assert.deepStrictEqual(
		Array.map([...next([quiet], at('22:05')), ...next([ON_BOARD], NOW)], ride => words(ride.note)),
		['Platform 9, seen 21:40', '']
	)
	// One that arrived within the hour stands on the page, but nothing is to come.
	for (const time of ['00:20', '03:00']) {
		assert.deepStrictEqual(nextRides(itinerary([first()], at(time, 24)), at(time, 24)), Option.none())
	}
})

it('tells a chat what a day lost, and the day each ride leaves', () => {
	const cancelled = first({state: 'cancelled'})
	const replacement = train('5', {arrives: at('23:59'), departs: at('22:40'), from: MILANO, number: '9739', to: VERONA})
	const instead = next([cancelled, replacement], at('10:00', 21))
	assert.deepStrictEqual(
		Array.map(instead, ride => [ride.id, ride.date]),
		[
			[cancelled.id, Option.some('Mon 23 Nov')],
			[replacement.id, Option.some('Mon 23 Nov')]
		]
	)
})

function lines(rides: readonly Ride[], now: DateTime.Utc, options: {readonly past?: boolean} = {}) {
	return tripLines(itinerary(rides, now), now, {past: options.past === true})
}

it('draws the days to come soonest first and the ones travelled newest first, each with its date but today', () => {
	const now = at('22:05')
	const older = train('6', {arrives: at('11:00', 18), departs: at('09:00', 18), number: '9703'})
	const rides = [LATER, second(), first(), GONE, older]
	function days(options: {readonly past: boolean}) {
		return Array.map(lines(rides, now, options), line => [
			Option.getOrElse(line.date, Function.constant('')),
			...Array.map(line.rides, Struct.get('number'))
		])
	}
	assert.deepStrictEqual(days({past: false}), [
		['', 'R 9737', 'R 3522'],
		['Wed 25 Nov', 'R 9541']
	])
	assert.deepStrictEqual(days({past: true}), [
		['Fri 20 Nov', 'R 9701'],
		['Wed 18 Nov', 'R 9703']
	])
	assert.deepStrictEqual(lines([GONE], now), [])
	// Travelled today, it has no time left to say so by.
	assert.deepStrictEqual(Array.map(lines([ON_BOARD], at('12:00'), {past: true}), Struct.get('date')), [
		Option.some('Mon 23 Nov')
	])
	// Two bookings of one service are a line each, under one date, and stand together as one day.
	const twins = lines(
		[first(), LATER, Ride.make({...Struct.pick(LATER, Struct.keys(Ride.fields)), id: ON_BOARD.id})],
		now
	)
	assert.deepStrictEqual(Array.map(twins, Struct.get('date')), [
		Option.none(),
		Option.some('Wed 25 Nov'),
		Option.none()
	])
	assert.deepStrictEqual(Array.map(dayLines(twins), Array.length), [1, 2])
	// After a ride under way since yesterday, today says its own.
	const night = train('6', {arrives: at('08:00'), departs: at('22:00', 22), number: '35'})
	assert.deepStrictEqual(Array.map(lines([night, first(), LATER], NOW), Struct.get('date')), [
		Option.some('Sun 22 Nov'),
		Option.some('Today'),
		Option.some('Wed 25 Nov')
	])
	// Travelled or not, one that did not run still says so.
	const dropped = train('6', {
		arrives: at('11:00', 18),
		departs: at('09:00', 18),
		live: Schema.decodeSync(RideTracking)({checkedAt: DateTime.toEpochMillis(at('08:00', 18)), state: 'cancelled'}),
		number: '9703'
	})
	assert.strictEqual(words(lines([dropped], now, {past: true})[0]?.rides[0]?.left ?? Option.none()), 'Cancelled, error')
})

function timesLeft(rides: readonly Ride[], now: DateTime.Utc) {
	return pipe(
		lines(rides, now),
		Array.flatMap(Struct.get('rides')),
		Array.map(ride => words(ride.left))
	)
}

it('counts the time left to leave, then to arrive, and in days once it is far off', () => {
	assert.deepStrictEqual(timesLeft([first(), LATER], at('22:05')), ['17\u00A0min, error', '2 days'])
	assert.deepStrictEqual(timesLeft([LATER], at('17:00', 24)), ['Tomorrow'])
	// The second of a connection comes after the minutes to change, so it says its day.
	assert.deepStrictEqual(timesLeft([first(), second()], at('09:00', 20)), ['3 days', 'Mon 23 Nov'])
	assert.deepStrictEqual(timesLeft([LATER], at('02:00', 25)), ['15\u00A0h\u00A005\u00A0min'])
	assert.deepStrictEqual(timesLeft([LATER], at('16:00', 25)), ['1\u00A0h\u00A005\u00A0min, healthy'])
	assert.deepStrictEqual(timesLeft([LATER], at('16:55', 25)), ['10\u00A0min, warning'])
	assert.deepStrictEqual(timesLeft([ON_BOARD], NOW), ['3\u00A0h\u00A017\u00A0min, healthy'])
	assert.deepStrictEqual(timesLeft([first({state: 'diverted'})], at('22:05')), ['Diverted, error'])
})

it('says the change onto the next ride, where it is boarded, and what tells two bookings of one service apart', () => {
	const [today] = lines([first(), second()], at('22:05'))
	assert.deepStrictEqual(
		Array.map(today?.rides ?? [], ride => [words(ride.change), words(ride.note)]),
		[
			['8\u00A0min to change, warning', 'Platform 9, warning'],
			['', '']
		]
	)
	assert.deepStrictEqual(today?.rides[0]?.to, {name: 'Verona Porta Nuova', time: '23:34', was: Option.some('23:22')})
	const twins = Array.map(['12A', '14C'], (seat, index) =>
		train(`${20 + index}`, {
			arrives: at('20:40', 25),
			departs: at('17:05', 25),
			number: '553',
			reservation: seated(Option.none(), Option.some(seat))
		})
	)
	assert.deepStrictEqual(
		Array.flatMap(lines(twins, at('22:05')), line => Array.map(line.rides, ride => words(ride.note))),
		['Seat 12A', 'Seat 14C']
	)
})

function elsewhere(name: string) {
	const from = Schema.decodeSync(Place)({city: 'Milano', name, timeZone: 'UTC'})
	return Array.map(
		lines(
			[
				train('30', {arrives: at('09:00'), departs: at('08:00'), number: '9701'}),
				train('31', {arrives: at('11:00'), departs: at('09:30'), from, number: '9703', to: UDINE})
			],
			NOW
		)[0]?.rides ?? [],
		Struct.get('elsewhere')
	)
}

it('leaves from another station only when it is one, however a booking writes its name', () => {
	assert.deepStrictEqual(elsewhere('MILANO CENTRALE'), [false, false])
	assert.deepStrictEqual(elsewhere('Milano Porta Garibaldi'), [false, true])
})

function factsOf(rides: readonly Ride[], now: DateTime.Utc) {
	const ride = Option.fromUndefinedOr(lines(rides, now)[0]?.rides[0])
	const post = pipe(
		ride,
		Option.filter(found => !found.aboard),
		Option.flatMap(Struct.get('step')),
		Option.flatMap(Struct.get('to')),
		Option.flatMap(Struct.get('post'))
	)
	const facts = Option.match(ride, {onNone: Array.empty, onSome: Struct.get('facts')})
	return Array.map([...Option.toArray(post), ...facts], fact =>
		Array.join([fact.label, fact.value, ...Option.toArray(fact.seenAt)], ' ')
	)
}

it('counts nobody on board while a report made since the departure has the train at its platform', () => {
	const waiting = first({checkedAt: DateTime.toEpochMillis(at('22:23'))})
	const now = at('22:24')
	assert.deepStrictEqual(factsOf([waiting], now), ['Platform 9', 'Coach 8', 'Seat 7B'])
	assert.deepStrictEqual(timesLeft([waiting], now), ['Check departure, error'])
	// A closed ride shows no time left, so its label says it.
	assert.match(lines([waiting], now)[0]?.rides[0]?.label ?? '', /Check departure$/u)
})

it('says Check arrival in amber while a train is still moving past its arrival, never a green zero', () => {
	function moving(checked: string, state: RideTracking['state'] = 'airborne') {
		const stamp = DateTime.toEpochMillis(at(checked))
		return train('10', {
			arrives: at('10:00'),
			departs: at('08:00'),
			live: Schema.decodeSync(RideTracking)({
				checkedAt: stamp,
				departureActual: DateTime.toEpochMillis(at('08:00')),
				state,
				statusCheckedAt: stamp
			}),
			number: '9715'
		})
	}
	assert.deepStrictEqual(timesLeft([moving('09:59')], at('09:59')), ['1\u00A0min, healthy'])
	assert.deepStrictEqual(timesLeft([moving('10:00')], at('10:00')), ['Check arrival, warning'])
	assert.deepStrictEqual(timesLeft([moving('10:20')], at('10:20')), ['Check arrival, warning'])
	assert.deepStrictEqual(timesLeft([moving('10:20', 'departed')], at('10:20')), ['Check arrival, warning'])
	const overdue = lines([moving('10:20')], at('10:20'))[0]?.rides[0]
	assert.strictEqual(words(overdue?.note ?? Option.none()), 'Check arrival, warning')
	assert.match(overdue?.label ?? '', /Check arrival$/u)
	// Once silent past arrival on a non-airborne state or actually arrived, the countdown clears.
	assert.deepStrictEqual(timesLeft([moving('09:50', 'departed')], at('10:20')), [''])
	assert.deepStrictEqual(timesLeft([moving('10:20', 'arrived')], at('10:20')), [''])
})

it('keeps the place of a platform not posted yet, and drops it once on board', () => {
	assert.deepStrictEqual(factsOf([LATER], at('16:00', 25)), ['Platform –', 'Coach 3', 'Seat 12A'])
	assert.deepStrictEqual(factsOf([LATER], at('16:00', 24)), ['Coach 3', 'Seat 12A'])
	// A flight says when it boards, which is before the time left runs out.
	const flight = Ride.make({
		...Struct.pick(LATER, Struct.keys(Ride.fields)),
		boardingAt: Option.some(at('16:35', 25)),
		mode: 'flight'
	})
	assert.deepStrictEqual(factsOf([flight], at('16:00', 25)), ['Gate –', 'Boards 16:35', 'Coach 3', 'Seat 12A'])
	assert.deepStrictEqual(factsOf([flight], at('17:30', 25)), ['Coach 3', 'Seat 12A'])
	assert.deepStrictEqual(factsOf([ON_BOARD], NOW), ['Coach 8', 'Seat 7B'])
	assert.deepStrictEqual(factsOf([first({checkedAt: DateTime.toEpochMillis(at('21:40'))})], at('22:05')), [
		'Platform 9 21:40',
		'Coach 8',
		'Seat 7B'
	])
	assert.deepStrictEqual(factsOf([second()], at('22:05')), ['Platform –', 'Coach 8', 'Seat 7B'])
})

function stepAt(rides: readonly Ride[], now: DateTime.Utc, index = 0) {
	return pipe(
		Option.fromUndefinedOr(lines(rides, now)[0]?.rides[index]),
		Option.flatMap(Struct.get('step')),
		Option.match({
			onNone: Array.empty<string>,
			onSome: step => [
				step.place,
				words(step.wait),
				// Each platform as the page shows it, and the time there.
				...Array.map([step.from, step.to], side =>
					Option.match(side, {
						onNone: Function.constant(''),
						onSome: shown =>
							Array.join(
								[
									...Option.toArray(Option.map(shown.post, post => `${post.value}${post.quiet ? ' quiet' : ''}`)),
									shown.time
								],
								' '
							)
					})
				)
			]
		})
	)
}

it('says the change first on board, from the platform it gets in at to the next one, and the arrival once nothing follows', () => {
	function riding(checked: string, gate: Partial<typeof RideTracking.Encoded> = {}) {
		const stamp = DateTime.toEpochMillis(at(checked))
		return train('50', {
			arrives: at('10:00'),
			departs: at('08:00'),
			live: Schema.decodeSync(RideTracking)({
				checkedAt: stamp,
				departureActual: DateTime.toEpochMillis(at('08:00')),
				state: 'airborne',
				statusCheckedAt: stamp,
				...gate
			}),
			number: '9721',
			to: VERONA
		})
	}
	const after = train('51', {arrives: at('11:30'), departs: at('10:21'), from: VERONA, number: '3921', to: UDINE})
	const now = at('09:16')
	const riding6 = riding('09:15', {arrivalGate: '6'})
	assert.deepStrictEqual(stepAt([riding6, after], now), [
		'Verona Porta Nuova',
		'21\u00A0min, healthy',
		'6 10:00',
		'– quiet 10:21'
	])
	assert.deepStrictEqual(stepAt([riding6], now), ['Verona Porta Nuova', '44\u00A0min, healthy', '6 10:00', ''])
	// Nobody said yet where it gets in, and a report gone quiet only says where it last was.
	assert.deepStrictEqual(stepAt([riding('09:15')], now)[2], '– quiet 10:00')
	assert.deepStrictEqual(stepAt([riding('08:10', {arrivalGate: '6'})], now)[2], '6 quiet 10:00')
	// Once in, the next ride stands first and keeps the platform it is walked from.
	const landed = riding('10:01', {
		arrivalActual: DateTime.toEpochMillis(at('10:00')),
		arrivalGate: '6',
		state: 'arrived'
	})
	assert.deepStrictEqual(stepAt([landed, after], at('10:02'), 1), [
		'Verona Porta Nuova',
		'19\u00A0min, healthy',
		'6 10:00',
		'– quiet 10:21'
	])
	assert.deepStrictEqual(
		Option.fromUndefinedOr(lines([riding6], at('09:00'))[0]?.rides[0]?.ridden),
		Option.some(Option.some(50))
	)
})

it('knows a train by the sign it carries, however its ticket writes the number, and any other ride by its title', () => {
	const rides = Array.map(
		[
			{airlineCode: 'FR', mode: 'train' as const, number: 'FR 9515'},
			{airlineCode: 'REG', mode: 'train' as const, number: '3921'},
			{airlineCode: 'FR', mode: 'flight' as const, number: '553'},
			{airlineCode: 'FA', mode: 'train' as const, number: '8506'}
		],
		fields => markOf(Ride.make({...Struct.pick(LATER, Struct.keys(Ride.fields)), ...fields}))
	)
	assert.deepStrictEqual(rides, [
		Option.some({number: '9515', sign: 'FR'}),
		Option.some({number: '3921', sign: 'R'}),
		Option.none(),
		Option.none()
	])
})
