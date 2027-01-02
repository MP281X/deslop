import {
	Array,
	DateTime,
	Duration,
	Equal,
	Function,
	HashMap,
	HashSet,
	Number,
	Option,
	Order,
	String,
	Struct,
	pipe
} from 'effect'

import {clockIn} from '@deslop/components/format'

import {providerOf} from './status.ts'

import {RideTracking} from '#rides/contract.ts'
import type {Place, Ride} from '#rides/contract.ts'
import {departureOf, wallTime} from '#rides/shared.ts'

export const ROME = 'Europe/Rome'

// RFI runs the stations of both companies, and shows the departures board of each on a public page of its own.
export const RFI = 'https://iechub.rfi.it/ArriviPartenze/ArrivalsDepartures'

const ROMAN = String.split(
	'I II III IV V VI VII VIII IX X XI XII XIII XIV XV XVI XVII XVIII XIX XX XXI XXII XXIII XXIV XXV XXVI XXVII XXVIII XXIX XXX',
	' '
)

// One suffix as each source spells it. High-speed platforms are numbered with the rest, so "AV" adds nothing.
const SUFFIXES = HashMap.make(['AV', ''], ['BIS', 'B'], ['PE', 'EST'], ['PO', 'OVEST'], ['TR', 'TRONCO'])

// A platform in one spelling, whoever names it: "V-PO" and "5-OVEST" are 5 OVEST, "1 G" is 1G, and 1A stays apart from 1. What starts with no number, such as "AV" or the forecourt's "PF", names no platform.
export function platform(label: Option.Option<string>) {
	return pipe(
		label,
		Option.map(raw => String.toUpperCase(String.trim(raw))),
		Option.flatMap(
			String.match(/^(?:(?<digits>\d+)[\s.-]*|(?<roman>[IVX]+)(?:[\s.-]+|(?=[A-Z]?$)))(?<suffix>[A-Z]*)$/u)
		),
		Option.flatMap(found => {
			const [, digits = '', roman = '', raw = ''] = found
			const suffix = pipe(SUFFIXES, HashMap.get(raw), Option.getOrElse(Function.constant(raw)))
			return pipe(
				ROMAN,
				Array.findFirstIndex(numeral => numeral === roman),
				Option.map(Number.increment),
				Option.orElse(() => Number.parse(digits)),
				Option.map(number => `${number}${suffix.length > 1 ? ' ' : ''}${suffix}`)
			)
		})
	)
}

function textOf(html: string) {
	return pipe(html, String.replaceAll(/<[^>]*>|&#?\w+;|\s+/gu, ' '), String.replaceAll(/ +/gu, ' '), String.trim)
}

const SPELLED = HashMap.make(['CLE', 'CENTRALE'], ['PTA', 'PORTA'], ['PZA', 'PIAZZA'])
const JOINING = HashSet.make('D', 'DE', 'DEL', 'DELLA', 'DI')

// A station's name in words a ticket and the board share: "C.le" as CENTRALE, "SMN" as its initials.
function wordsOf(name: string) {
	return pipe(
		name,
		String.normalize('NFD'),
		String.replaceAll(/\p{M}/gu, ''),
		String.toUpperCase,
		String.replaceAll(/\b(?<first>[CP])\.\s?(?<rest>LE|TA|ZA)\b/gu, '$<first>$<rest>'),
		String.split(/[^A-Z\d]+/u),
		Array.flatMap(word =>
			pipe(
				SPELLED,
				HashMap.get(word),
				Option.map(Array.of),
				Option.getOrElse(() =>
					Option.isSome(String.match(word, /^[B-DF-HJ-NP-TV-Z]{2,3}$/u)) ? String.split(word, '') : [word]
				)
			)
		),
		Array.filter(word => String.isNonEmpty(word) && !HashSet.has(JOINING, word))
	)
}

// A ticket shortens any word to its letter, "P. Susa"; the board only its saints, "S.LUCIA".
function sameWord(printed: string, posted: string) {
	return (
		printed === posted ||
		(printed.length === 1 && String.startsWith(posted, printed)) ||
		(posted === 'S' && String.startsWith(printed, 'SAN'))
	)
}

export type Station = {readonly id: string; readonly words: readonly string[]}

// Every station with a board, from the page that offers them; none when it no longer lists any.
export function stationsFrom(html: string) {
	return pipe(
		String.matchAll(html, /<option[^>]*?\svalue="(?<id>\d+)">(?<name>[^<]+)/gu),
		Array.fromIterable,
		Array.map(found => ({id: found[1] ?? '', words: wordsOf(textOf(found[2] ?? ''))}) satisfies Station),
		Option.liftPredicate(Array.isArrayNonEmpty)
	)
}

// The one station whose name holds the ticket's words in order with the fewest others, one that starts with them first: "Verona" is none of its stations, nor VILLAFRANCA DI VERONA. Two as close say nothing.
function closest(stations: readonly Station[], words: readonly string[]) {
	const held = pipe(
		stations,
		Array.filter(
			station =>
				Array.isReadonlyArrayNonEmpty(words) &&
				Array.reduce(station.words, 0, (at, word) => (sameWord(words[at] ?? '', word) ? Number.increment(at) : at)) ===
					words.length
		),
		Array.sortWith(station => station.words.length, Order.Number)
	)
	const starting = Array.filter(held, station => sameWord(words[0] ?? '', station.words[0] ?? ''))
	const [first, second] = Array.isArrayNonEmpty(starting) ? starting : held
	return Option.filter(Option.fromUndefinedOr(first), found => second?.words.length !== found.words.length)
}

// The board of a ticket's station, with its city first for one printed as "Rogoredo" or "Porta Nuova".
export function stationOf(stations: readonly Station[], place: Place) {
	const name = wordsOf(place.name)
	const city = Option.match(place.city, {onNone: () => [], onSome: wordsOf})
	return pipe(
		Array.contains(name, city[0]) ? Option.none() : closest(stations, [...city, ...name]),
		Option.orElse(() => closest(stations, name)),
		Option.map(Struct.get('id'))
	)
}

// One train as a board lists it.
export type BoardRow = {
	readonly carrier: string
	readonly clock: string
	readonly number: string
	readonly platform: string
}

export type Board = {readonly at: DateTime.Utc; readonly rows: readonly BoardRow[]}

function cellOf(row: string, id: string) {
	return pipe(
		row,
		String.match(new RegExp(`<td[^>]*\\sid="${id}"[^>]*>(.*?)</td>`, 'su')),
		Option.map(found => found[1] ?? '')
	)
}

// A board: when it was drawn and the trains it lists. None when the page is laid out in any way but the one known, down to a single row.
export function boardFrom(html: string): Option.Option<Board> {
	return Option.all({
		at: pipe(
			html,
			String.match(/id="UltimoaggiData".*?<\/label>/su),
			Option.map(found => textOf(found[0])),
			Option.flatMap(
				String.match(/(?<day>\d{2})\/(?<month>\d{2})\/(?<year>\d{4}) alle ore (?<clock>\d{2}:\d{2}):\d{2}/u)
			),
			Option.flatMap(found => wallTime(`${found[3]}-${found[2]}-${found[1]}T${found[4]}`, ROME))
		),
		rows: pipe(
			html,
			String.match(/<tbody id="bodyTabId">(?<rows>.*?)<\/tbody>/su),
			Option.flatMap(body =>
				pipe(
					String.matchAll(body[1] ?? '', /<tr\b.*?<\/tr>/gsu),
					Array.fromIterable,
					Array.map(row =>
						Option.all({
							// A company is drawn as its logo.
							carrier: pipe(
								cellOf(row[0], 'RVettore'),
								Option.map(String.replace(/<img[^>]*?\salt="(?<name>[^"]*)"[^>]*>/u, '$<name>')),
								Option.map(textOf)
							),
							clock: pipe(
								cellOf(row[0], 'ROrario'),
								Option.map(textOf),
								Option.filter(clock => Option.isSome(String.match(clock, /^(?:\d{2}:\d{2})?$/u)))
							),
							number: Option.map(cellOf(row[0], 'RTreno'), textOf),
							platform: Option.map(cellOf(row[0], 'RBinario'), textOf)
						})
					),
					Option.liftPredicate(Array.isArrayNonEmpty),
					Option.flatMap(Option.all),
					// A short list is filled up with blank rows.
					Option.map(Array.filter(row => String.isNonEmpty(row.number)))
				)
			),
			// Once its last train has left, a board draws this note in place of the table.
			Option.orElse(() => pipe(html, Option.liftPredicate(String.includes('class="errorNoTreni"')), Option.as([])))
		)
	})
}

// The booked train on its station's board: the company, number and minute all agree. A board looks a few hours ahead.
export function trainOn(board: Board, train: Ride) {
	const clock = clockIn(train.departs, ROME)
	const found = Array.filter(
		board.rows,
		row =>
			row.number === train.number &&
			row.clock === clock &&
			(row.carrier === 'ITALO') === (providerOf(train) === 'italo')
	)
	return Option.filter(Array.head(found), () => found.length === 1)
}

// The board is asked in the last 90 minutes, until the train is seen leaving or half an hour after it should have.
export function boardWanted(ride: Ride, now: DateTime.Utc) {
	return (
		ride.mode === 'train' &&
		!Option.exists(ride.live, live => live.state !== 'scheduled') &&
		DateTime.between(now, {
			// A board names no day, so past half a day it may show the next day's train.
			maximum: pipe(
				departureOf(ride),
				DateTime.addDuration(Duration.minutes(30)),
				DateTime.min(DateTime.addDuration(ride.departs, Duration.hours(12)))
			),
			minimum: DateTime.subtractDuration(ride.departs, Duration.minutes(90))
		})
	)
}

function fresh(word: Option.Option<string>, before: Option.Option<string>) {
	return Option.filter(word, now => !Option.contains(before, now))
}

// Whose platform holds: a source moves it only by saying something new, and the operator only while the board is silent, so two that disagree never take turns. What the board said stays when it falls silent, as one that is down does.
function platformFrom(
	last: Option.Option<RideTracking>,
	said: {board: Option.Option<string>; operator: Option.Option<string>}
) {
	const boardGate = Option.flatMap(last, Struct.get('boardGate'))
	const operatorGate = Option.flatMap(last, Struct.get('operatorGate'))
	const shown = platform(Option.flatMap(last, Struct.get('departureGate')))
	return {
		boardGate: Option.orElse(said.board, () => boardGate),
		departureGate: Option.firstSomeOf([
			fresh(said.board, boardGate),
			Option.isSome(said.board) ? Option.none() : fresh(said.operator, operatorGate),
			Option.filter(shown, () => Option.isSome(boardGate)),
			said.operator
		]),
		operatorGate: Option.orElse(said.operator, () => operatorGate)
	}
}

// What the operator reports of a train with the platform its station posts. Italo knows nothing of a train until it sets out, so there the board alone says it is coming. Each fact keeps its own check time so one source never certifies an older answer from the other.
export function trainReport(
	train: Ride,
	now: DateTime.Utc,
	said: {readonly board: Option.Option<string>; readonly operator: Option.Option<RideTracking>}
) {
	const operatorGate = Option.flatMap(said.operator, Struct.get('departureGate'))
	return pipe(
		said.operator,
		Option.orElse(() =>
			Option.map(said.board, () =>
				Option.match(train.live, {
					onNone: () => RideTracking.make({checkedAt: now, state: 'scheduled'}),
					onSome: last =>
						RideTracking.make(
							Struct.assign(last, {checkedAt: now, departureGate: Option.none(), previousGate: Option.none()})
						)
				})
			)
		),
		Option.map(report => {
			const gates = platformFrom(train.live, {board: said.board, operator: operatorGate})
			const gateConfirmed =
				Option.isSome(gates.departureGate) &&
				(Equal.equals(said.board, gates.departureGate) || Equal.equals(operatorGate, gates.departureGate))
			const gateCheckedAt = Option.flatMap(gates.departureGate, () =>
				gateConfirmed ? Option.some(now) : Option.flatMap(train.live, Struct.get('gateCheckedAt'))
			)
			const statusCheckedAt = Option.isSome(said.operator)
				? Option.some(now)
				: Option.flatMap(train.live, Struct.get('statusCheckedAt'))
			const seen = [
				platform(Option.flatMap(train.live, Struct.get('departureGate'))),
				platform(Option.flatMap(train.live, Struct.get('previousGate')))
			]
			return RideTracking.make(
				Struct.assign(report, {
					...gates,
					gateCheckedAt,
					// An observed move comes before the timetable's platform, and is still told on later reports that agree. While no platform is named, the last one waits here for the next.
					previousGate: Option.match(gates.departureGate, {
						onNone: () => Option.firstSomeOf(seen),
						onSome: gate =>
							pipe([...seen, report.previousGate], Array.map(Option.filter(old => old !== gate)), Option.firstSomeOf)
					}),
					statusCheckedAt
				})
			)
		})
	)
}
