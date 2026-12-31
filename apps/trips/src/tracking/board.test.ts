import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Function, Option, Schema, String, Struct, pipe} from 'effect'

import {boardFrom, boardWanted, platform, stationOf, stationsFrom, trainOn, trainReport} from './board.ts'

import {alertsOf} from '#push/policy.ts'
import {Place, Reservation, Ride, RideId, RideTracking} from '#rides/contract.ts'

const DEPARTS = DateTime.makeUnsafe('2026-12-31T23:10:00Z')
const NOW = DateTime.makeUnsafe('2026-12-31T22:50:00Z')

function placeOf(name: string, city: string) {
	return Schema.decodeSync(Place)({city, name, timeZone: 'Europe/Rome'})
}

function train(airline: string, live: Ride['live'] = Option.none()) {
	return Ride.make({
		airline,
		airlineCode: 'FR',
		arrives: DateTime.addDuration(DEPARTS, Duration.hours(1)),
		boardingAt: Option.none(),
		departs: DEPARTS,
		from: placeOf('Milano Centrale', 'Milano'),
		id: RideId.make('7f0c8f8e-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
		live,
		mode: 'train',
		number: '9505',
		reservation: Reservation.make({boardingPass: false, status: 'confirmed'}),
		to: placeOf('Bologna Centrale', 'Bologna')
	})
}

function read(labels: readonly string[]) {
	return Array.map(labels, label => Option.getOrElse(platform(Option.some(label)), Function.constant('none')))
}

it('reads one platform from every spelling of it, and none from a label without a number', () => {
	assert.deepStrictEqual(read(['5 OVEST', '5-OVEST', 'V-PO', 'V']), ['5 OVEST', '5 OVEST', '5 OVEST', '5'])
	assert.deepStrictEqual(read(['1 G', '1G', '1A', 'IA', '1']), ['1G', '1G', '1A', '1A', '1'])
	assert.deepStrictEqual(read(['II EST', '2-EST', '20 BIS', '20B', '1 TRONCO', '1TR', '18 AV']), [
		'2 EST',
		'2 EST',
		'20B',
		'20B',
		'1 TRONCO',
		'1 TRONCO',
		'18'
	])
	assert.deepStrictEqual(read([' AV', 'PF', 'INTERNO', '', '-']), Array.replicate('none', 5))
})

it('finds a ticket’s station by its words, and none where two fit as well', () => {
	const stations = Option.getOrThrow(
		stationsFrom(
			pipe(
				[
					'MILANO CERTOSA',
					'MILANO ROGOREDO',
					'TORINO PORTA NUOVA',
					'VERONA PORTA NUOVA',
					'VENEZIA MESTRE',
					'VENEZIA MESTRE OSPEDALE',
					'VENEZIA S.LUCIA',
					'FIRENZE SANTA MARIA NOVELLA',
					'BOLOGNA CENTRALE',
					'BOLOGNA C.LE/AV',
					'FORLI&#39;',
					'L&#39;AQUILA',
					'VERONA PORTA VESCOVO',
					'VILLAFRANCA DI VERONA'
				],
				Array.map((name, index) => `<option value="${index}">${name}</option>`),
				Array.append('<option selected="selected" value="99">MILANO CENTRALE</option>'),
				Array.join('\n')
			)
		)
	)
	function find(name: string, city: string) {
		return Option.getOrElse(stationOf(stations, placeOf(name, city)), Function.constant('none'))
	}
	assert.deepStrictEqual(
		[find('Milano Centrale', 'Milano'), find('Rogoredo', 'Milano'), find('Porta Nuova', 'Torino')],
		['99', '1', '2']
	)
	assert.deepStrictEqual(
		[find('Verona P.N.', 'Verona'), find('Venezia Mestre', 'Mestre'), find('Venezia Santa Lucia', 'Venice')],
		['3', '4', '6']
	)
	assert.deepStrictEqual(
		[find('Firenze S. M. Novella', 'Florence'), find('Bologna C.le', 'Bologna'), find('Forlì', 'Forlì')],
		['7', '8', '10']
	)
	assert.deepStrictEqual(
		[find('Milano', 'Milano'), find('Verona', 'Verona'), find('Lugano', 'Lugano')],
		['none', 'none', 'none']
	)
})

function row(carrier: string, number: string, clock: string, label: string) {
	return `<tr id="${number}" name="treno"><td id="RVettore" headers="HVettore"><img alt="${carrier}" src="x" /></td><td id="RTreno" headers="HTreno">${number} </td><td id="ROrario" headers="HOrario">${clock}</td><td id="RBinario" headers="HBinario"><div> ${label} </div></td></tr>`
}

function page(rows: readonly string[]) {
	return `<label id="UltimoaggiData">LIVE <span> aggiornato il  </span> 31/12/2026 <span> alle ore  </span> 23:50:12</label><table><tbody id="bodyTabId">${Array.join(rows, '\n')}</tbody></table>`
}

it('takes a train by its company, number and minute, over midnight too', () => {
	const board = Option.getOrThrow(
		boardFrom(
			page([
				row('ITALO', '9505', '00:10', '3'),
				row('FRECCIAROSSA', '9505', '23:40', '4'),
				row('FRECCIAROSSA', '9505', '00:10', '5'),
				row('', '', '', '')
			])
		)
	)
	assert.deepStrictEqual([board.at, board.rows.length], [DateTime.makeUnsafe('2026-12-31T22:50:00Z'), 3])
	assert.deepStrictEqual(
		Array.map(['Trenitalia', 'Italo'], airline => Option.map(trainOn(board, train(airline)), Struct.get('platform'))),
		[Option.some('5'), Option.some('3')]
	)
})

it('reads no board laid out in another way', () => {
	assert.isTrue(Option.isNone(boardFrom(page([]))))
	assert.isTrue(Option.isNone(boardFrom(page([row('ITALO', '9505', 'soon', '3')]))))
	assert.isTrue(Option.isNone(boardFrom('<html>Pagina non disponibile</html>')))
	const over = String.replace(
		page([]),
		/<table>.*<\/table>/su,
		'<label class="errorNoTreni">DATI NON DISPONIBILI</label>'
	)
	assert.deepStrictEqual(Option.map(boardFrom(over), Struct.get('rows')), Option.some([]))
})

it('asks the board only from 90 minutes before a train until it is gone', () => {
	const left = RideTracking.make({checkedAt: NOW, state: 'airborne'})
	const late = RideTracking.make({
		checkedAt: NOW,
		departureEstimated: Option.some(DateTime.addDuration(DEPARTS, Duration.hours(2))),
		state: 'scheduled'
	})
	const dayLate = RideTracking.make({
		checkedAt: NOW,
		departureEstimated: Option.some(DateTime.addDuration(DEPARTS, Duration.hours(24))),
		state: 'scheduled'
	})
	function wanted(minutes: number, live: Ride['live'] = Option.none()) {
		return boardWanted(train('Italo', live), DateTime.addDuration(DEPARTS, Duration.minutes(minutes)))
	}
	assert.deepStrictEqual(
		[
			wanted(-91),
			wanted(-90),
			wanted(30),
			wanted(31),
			wanted(100, Option.some(late)),
			wanted(-5, Option.some(left)),
			wanted(1440, Option.some(dayLate))
		],
		[false, true, true, false, true, false, false]
	)
})

// Every report of one train in turn, by what the board and the operator say: the platform shown and the one before it.
function told(turns: readonly (readonly [board: string, operator: string])[]) {
	return pipe(
		turns,
		Array.scan(train('Trenitalia'), (ride, said) =>
			train(
				'Trenitalia',
				trainReport(ride, NOW, {
					board: platform(Option.some(said[0])),
					operator: Option.some(
						RideTracking.make({checkedAt: NOW, departureGate: platform(Option.some(said[1])), state: 'scheduled'})
					)
				})
			)
		),
		Array.drop(1),
		Array.map(ride => ({
			alerts: pipe(
				alertsOf(ride, NOW, {rides: []}),
				Array.filter(alert => alert.category === 'gate'),
				Array.map(Struct.get('title'))
			),
			gate: pipe(ride.live, Option.flatMap(Struct.get('departureGate')), Option.getOrElse(Function.constant('none')))
		}))
	)
}

function shown(turns: Parameters<typeof told>[0]) {
	return Array.map(told(turns), Struct.get('gate'))
}

it('never takes turns between a board and an operator that disagree', () => {
	// The board speaks last, goes silent and returns; the operator only repeats itself.
	assert.deepStrictEqual(
		shown([
			['', '7'],
			['8', '7'],
			['', '7'],
			['8', '7'],
			['', ''],
			['8', '7']
		]),
		['7', '8', '8', '8', '8', '8']
	)
	// A new word from the operator counts while the board is silent, and the board’s old one does not take it back.
	assert.deepStrictEqual(
		shown([
			['8', ''],
			['', '9'],
			['8', '9'],
			['', '9'],
			['10', '9']
		]),
		['8', '9', '9', '9', '10']
	)
})

it('follows the operator alone where no board spoke', () => {
	assert.deepStrictEqual(
		shown([
			['', '4'],
			['AV', '5'],
			['', '']
		]),
		['4', '5', 'none']
	)
})

it('tells a change with both numbers, and another spelling as none', () => {
	assert.deepStrictEqual(
		Array.map(
			told([
				['V-PO', ''],
				['5-OVEST', '5 OVEST'],
				['6', '5 OVEST'],
				['6', '6']
			]),
			Struct.get('alerts')
		),
		[
			['FR 9505 · Platform 5 OVEST'],
			['FR 9505 · Platform 5 OVEST'],
			['FR 9505 · Platform 5 OVEST → 6'],
			['FR 9505 · Platform 5 OVEST → 6']
		]
	)
})

it('lets the board alone say an Italo train is coming, and keeps what the operator last knew of it', () => {
	const said = {board: Option.some('16'), operator: Option.none<RideTracking>()}
	const first = trainReport(train('Italo'), NOW, said)
	assert.deepStrictEqual(
		Option.map(first, Struct.pick(['departureEstimated', 'departureGate', 'state'])),
		Option.some({departureEstimated: Option.none(), departureGate: Option.some('16'), state: 'scheduled' as const})
	)
	assert.isTrue(Option.isNone(trainReport(train('Italo', first), NOW, {...said, board: Option.none()})))
})

it('tells the platform a train had before the operator took it back', () => {
	assert.deepStrictEqual(
		Array.map(
			told([
				['', '4'],
				['', ''],
				['6', '6']
			]),
			Struct.get('alerts')
		),
		[['FR 9505 · Platform 4'], [], ['FR 9505 · Platform 4 → 6']]
	)
})
