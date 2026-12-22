import {Array, Function, Option, String, Struct, pipe} from 'effect'

import {noneFor} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {Answer, AnswerLead, AnswerLines} from '@deslop/components/web/answer'
import {Button, Toolbar} from '@deslop/components/web/controls'
import {Wrap} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Cell, RowTarget, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions, Target} from '@deslop/components/web/table'
import {CodeRow, CodeTile, Journey, SeatTile, TripLeg, TripLegs} from '@deslop/components/web/trip'

import type {TripsScreen} from '#app'

import {TRIPS_SYMBOL, TRIPS_WORDS, dayRow, shownDays, tilesOf} from './screen.ts'
import type {LegCard, Trip} from './screen.ts'

import {TripsRoute, dayRoute} from '#itinerary/contract.ts'
import type {Itinerary} from '#itinerary/screen.ts'
import type {BoardingCode} from '#tickets/shared.ts'

const COLUMNS = {
	date: {label: 'Date', width: '72px'},
	time: {end: true, label: 'Departs', width: '72px'},
	trip: {label: 'Trip', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

// Every trip, the coming ones over the travelled ones, one line each.
export function directory(h: WebHost, flights: Itinerary, screen: TripsScreen) {
	const days = shownDays(flights, screen.query)
	if (Array.isReadonlyArrayEmpty(days.upcoming) && Array.isReadonlyArrayEmpty(days.past)) {
		const query = String.trim(screen.query)
		return String.isNonEmpty(query)
			? Empty(h, {symbol: STATE_SYMBOLS.search, title: noneFor('trains', query)})
			: Empty(h, {...TRIPS_WORDS.noTrips, symbol: TRIPS_SYMBOL})
	}
	return Table(h, {
		columns: [COLUMNS.date, COLUMNS.trip, COLUMNS.time],
		groups: pipe(
			[
				{days: days.upcoming, title: TRIPS_WORDS.coming, tone: undefined},
				{days: days.past, title: TRIPS_WORDS.travelled, tone: 'inactive' as const}
			],
			Array.filter(group => Array.isReadonlyArrayNonEmpty(group.days)),
			Array.map(group =>
				TableGroup(h, {
					count: group.days.length,
					key: group.title,
					rows: Array.map(group.days, day => {
						const row = dayRow(day)
						const target = {
							href: TripsRoute.print(dayRoute(day.id)),
							open: (link: Parameters<Target<never>['open']>[0]) => screen.selection.select(link, ROW_OPEN, day.id)
						} satisfies Target<never>
						return TableRow(h, {key: row.id}).children(
							Cell(h, COLUMNS.date, {code: true}).children(Text(h, {text: row.date, tone: group.tone})),
							Cell(h, COLUMNS.trip, {name: true}).children(
								RowTarget(h, target, {
									current: Option.exists(screen.trip, trip => trip.id === row.id),
									label: row.label
								}).children(Text(h, {text: `${row.from} → ${row.to}`, tone: group.tone}))
							),
							Cell(h, COLUMNS.time, {code: true}).children(
								Text(h, {
									text: row.time,
									tone: pipe(
										row.alert,
										Option.map(Struct.get('state')),
										Option.getOrElse(() => group.tone)
									)
								})
							)
						)
					}),
					title: group.title
				})
			)
		),
		headless: true,
		key: 'trips',
		label: 'Trips'
	})
}

function tripLead(h: WebHost, trip: Trip) {
	return AnswerLead(h, {
		note: {text: trip.lead.note, tone: trip.lead.noteTone},
		// A broken connection already speaks in the note.
		trouble: Option.filter(trip.trouble, trouble => trouble.text !== trip.lead.note),
		value: {text: trip.lead.value, tone: trip.lead.tone}
	})
}

// A leg's codes, its seats while they are read or where its ticket has none, and Wallet where only a pass can show them.
function boarding(h: WebHost, leg: LegCard, screen: TripsScreen) {
	const codes = screen.codes(leg.id, screen.preview.codes)
	const tiles = tilesOf(leg, Option.getOrElse(codes, Array.empty<BoardingCode>))
	const coded = Array.some(tiles, tile => Option.isSome(tile.code))
	if (Array.isReadonlyArrayEmpty(tiles)) return undefined
	return CodeRow(h).children(
		Array.map(tiles, (tile, index) => {
			const seat = Option.getOrElse(tile.seat, Function.constant(''))
			const name = Option.getOrElse(tile.name, Function.constant(''))
			const caption = pipe([seat, name], Array.filter(String.isNonEmpty), Array.join(' '))
			if (!coded && Option.isSome(codes)) return SeatTile(h, {name, seat}).key(`seat:${index}`)
			const tileView = CodeTile(h, {label: `Code, ${caption}`, name, seat, src: tile.code}).key(`code:${index}`)
			return Option.match(tile.code, {
				onNone: () => tileView,
				onSome: src => screen.preview.zoom(tileView, 'click', {src, text: caption})
			})
		})
	)
}

function postOf(leg: LegCard) {
	return Option.match(leg.failed, {
		onNone: () =>
			Option.map(leg.post, post => ({
				quiet: Option.isSome(post.seenAt),
				tone: post.tone,
				value: Option.match(post.seenAt, {
					onNone: () => `${post.label} ${post.value}`,
					onSome: at => `${post.label} ${post.value} at ${at}`
				}),
				was: post.was
			})),
		onSome: failed =>
			Option.some({quiet: false, tone: Option.some('error' as const), value: failed, was: Option.none()})
	})
}

// The trip on show: the time left, the journey to scale, then each leg with where to stand and its codes.
export function tripPage(h: WebHost, trip: Trip, screen: TripsScreen) {
	const last = Array.lastNonEmpty(trip.legs)
	return Answer(h).children(
		tripLead(h, trip),
		Journey(h, {
			end: last.to,
			label: pipe(trip.legs, Array.map(Struct.get('label')), Array.join('. ')),
			rides: Array.map(trip.legs, leg => ({
				arrives: leg.arrives,
				departs: leg.departs,
				from: {
					text: Option.match(leg.change, {
						onNone: () => leg.from,
						onSome: change => `${leg.fromCity}, ${Option.getOrElse(change.wait, () => change.text)}`
					}),
					tone: Option.flatMap(leg.change, Struct.get('tone'))
				},
				key: leg.id,
				weight: leg.weight
			}))
		}),
		TripLegs(h).children(
			Array.map(trip.legs, leg =>
				TripLeg(h, {
					body: [
						boarding(h, leg, screen),
						...Option.toArray(
							pipe(
								screen.tickets,
								Array.findFirst(doc => doc.flightId === leg.id && doc.mime === 'application/vnd.apple.pkpass'),
								Option.filter(() =>
									Option.exists(screen.codes(leg.id, screen.preview.codes), Array.isReadonlyArrayEmpty)
								),
								Option.map(doc =>
									Wrap(h).children(
										screen
											.act(Button(h, {disabled: Option.contains(screen.openingDocument, doc.id)}), 'click', () =>
												Option.some(`${leg.id}:ticket:${doc.id}`)
											)
											.children('Open in Wallet')
									)
								)
							)
						)
					],
					// What it offers beyond its codes, behind one button: its ticket first, its delete last.
					controls: Toolbar(h, {
						actions: [
							Control.cases.Menu.make({
								disabled: false,
								id: `more:${leg.id}`,
								items: Array.map(screen.actions(leg.id), action =>
									Option.match(action.href, {
										onNone: () =>
											Control.cases.Command.make({
												destructive: action.destructive,
												disabled: false,
												id: action.id,
												label: action.label,
												symbol: Option.some(action.symbol)
											}),
										onSome: href =>
											Control.cases.Link.make({
												disabled: false,
												href,
												id: action.id,
												label: action.label,
												symbol: Option.some(action.symbol)
											})
									})
								),
								label: `More for ${leg.number}`,
								symbol: Option.some('ellipsis')
							})
						],
						choose: screen.act
					}),
					dimmed: leg.past,
					key: leg.id,
					label: leg.label,
					places: leg.places,
					post: postOf(leg),
					symbol: leg.symbol,
					title: leg.number
				})
			)
		)
	)
}

// The answer to "when is my train" in a chat: the time left, what needs a look, and a line per leg.
export function tripAnswer(h: WebHost, trip: Option.Option<Trip>) {
	return Option.match(trip, {
		onNone: () => [Empty(h, {symbol: TRIPS_SYMBOL, title: TRIPS_WORDS.noTrips.title})],
		onSome: found => [
			tripLead(h, found),
			AnswerLines(
				h,
				Array.map(found.legs, leg => ({
					cells: [
						[leg.departs, leg.arrives],
						Option.toArray(Option.map(postOf(leg), post => ({...post, was: Option.none<string>()}))),
						[
							{
								tone: Option.none(),
								value: pipe(
									[leg.places, Array.join(Array.getSomes(Array.map(leg.seats, Struct.get('seat'))), ' ')],
									Array.filter(String.isNonEmpty),
									Array.join(', ')
								),
								was: Option.none()
							}
						]
					],
					key: leg.id,
					label: leg.label,
					title: leg.number
				}))
			)
		]
	})
}
