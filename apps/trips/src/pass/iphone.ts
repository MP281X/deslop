import {Array, Function, Option} from 'effect'

import {frame, ignoreSafeArea} from '@expo/ui/swift-ui/modifiers'

import {deleteItem} from '@deslop/components/components'
import type {SFSymbol, ToolbarOptions} from '@deslop/components/model'
import {system} from '@deslop/components/native/grouped'
import {linkRow, list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

import {dayFacts} from './screen.ts'
import type {BoardingPass} from './screen.ts'

import type {FlightRow} from '#itinerary/screen.ts'
import type {ProblemStatus} from '#itinerary/shared.ts'

// The colour of a state worth noticing, none for a calm one.
function stateColor(scheme: Scheme, status: Option.Option<ProblemStatus>) {
	return Option.match(status, {
		onNone: Function.constant(undefined),
		onSome: found => (found === 'error' ? palettes[scheme].error : palettes[scheme].warning)
	})
}

// The mark of a leg's end: a train for a train, else a plane leaving or arriving.
function endMark(pass: BoardingPass, end: {readonly arriving: boolean}) {
	if (pass.train) return 'train.side.front.car' as const
	return end.arriving ? ('airplane.arrival' as const) : ('airplane.departure' as const)
}

// A leg's end: where it is and when, an airport by its code and city, a station by its name.
function place(scheme: Scheme, pass: BoardingPass, at: BoardingPass['from'], end: {readonly arriving: boolean}) {
	return row<never>(system, {
		id: end.arriving ? 'to' : 'from',
		mark: LogoTile<never>(system, {scheme, symbol: endMark(pass, end), tint: palettes[scheme].secondary}),
		name: pass.train || at.code === at.city ? at.name : `${at.code} · ${at.city}`,
		value: at.time
	})
}

// A flight as a row of a section: its name, its one number, and colour when it is wrong.
function flightLine(scheme: Scheme, flight: FlightRow, name: string) {
	return row<never>(system, {
		color: stateColor(
			scheme,
			Option.map(flight.item.problem, problem => problem.status)
		),
		id: flight.item.id,
		name,
		value: Option.getOrUndefined(flight.item.trailing)
	})
}

// The pass's page: how the leg stands, its two ends, saved tickets, the facts of the day, then the calls, the onward leg and who sits where.
function passList(screen: TripsScreen, scheme: Scheme, pass: BoardingPass) {
	const facts = Array.map(dayFacts(pass).facts, fact =>
		row<never>(system, {id: fact.label, name: fact.label, value: fact.value})
	)
	return list<never>(system, {
		key: `flight:${Option.getOrElse(screen.defaultId, () => pass.headline)}`,
		rows: [
			...Option.toArray(
				Option.map(pass.status, state =>
					section<never>(
						system,
						'status',
						'',
						row<never>(system, {
							color: stateColor(scheme, Option.fromUndefinedOr(state.problem)),
							id: 'status',
							name: state.text
						})
					)
				)
			),
			section<never>(system, 'route', '', [
				place(scheme, pass, pass.from, {arriving: false}),
				place(scheme, pass, pass.to, {arriving: true})
			]),
			Array.isReadonlyArrayNonEmpty(pass.documents) &&
				section<never>(
					system,
					'tickets',
					'Ticket',
					Array.map(pass.documents, doc =>
						linkRow<never>(
							system,
							{
								id: `doc:${doc.id}`,
								mark: LogoTile<never>(system, {
									scheme,
									symbol: doc.mime === 'application/pdf' ? 'doc.text' : 'photo',
									tint: palettes[scheme].secondary
								}),
								name: doc.label
							},
							el => screen.openDocument(el, 'buttonPress', doc.id)
						)
					)
				),
			Array.isReadonlyArrayNonEmpty(facts) &&
				section<never>(system, 'facts', '', [
					...facts,
					...Option.toArray(
						Option.map(pass.aircraft, aircraft =>
							row<never>(system, {id: 'aircraft', name: 'Aircraft', value: aircraft})
						)
					)
				]),
			Array.isReadonlyArrayNonEmpty(pass.stops) &&
				section<never>(
					system,
					'stops',
					'Stops',
					Array.map(pass.stops, stop => flightLine(scheme, stop, stop.item.title))
				),
			...Option.toArray(
				Option.map(pass.connection, found =>
					section<never>(system, 'then', 'Then', flightLine(scheme, found, found.item.line))
				)
			),
			Array.isReadonlyArrayNonEmpty(pass.travellers) &&
				section<never>(
					system,
					'travellers',
					'Travellers',
					Array.map(pass.travellers, traveller => flightLine(scheme, traveller, traveller.item.title))
				)
		]
	})
}

// The detail's toolbar: the way to the airport, and Delete under a menu while the board is live.
function toolbarOf(screen: TripsScreen, id: string) {
	return {
		actions: [
			...screen.detailToolbar,
			...(screen.local
				? []
				: [
						{id: 'more', label: 'More', menu: [deleteItem(id, {disabled: screen.pending})], symbol: 'ellipsis' as const}
					])
		],
		choose: (el, event, idOf) =>
			screen.requestDelete(
				screen.toolbar.choose(el, event, payload => Option.filter(idOf(payload), found => found !== id)),
				event,
				payload => Option.filter(idOf(payload), found => found === id)
			)
	} satisfies ToolbarOptions
}

function unavailable(title: string, symbol: SFSymbol) {
	return {
		// The same centred state as the list's, over the whole column, so both halves sit at one height.
		content: () =>
			system
				.Unavailable<never>()
				.prop('title', title)
				.prop('systemImage', symbol)
				.prop('modifiers', [frame({maxHeight: Infinity, maxWidth: Infinity}), ignoreSafeArea()]),
		read: READY,
		title: ''
	} satisfies ColumnOptions<never>
}

// The leg open beside or over the list: the one chosen, else the next one.
export function detail(screen: TripsScreen, scheme: Scheme) {
	return Option.match(Option.all({board: screen.board, id: screen.defaultId}), {
		onNone: () => {
			if (screen.loading) return {...unavailable('', 'airplane'), read: {...READY, loading: true}}
			if (screen.missing) return unavailable('Not Found', 'questionmark.folder')
			return unavailable('No Flights', 'airplane')
		},
		onSome: found => ({
			content: () => passList(screen, scheme, found.board),
			read: READY,
			subtitle: found.board.line,
			title: found.board.headline,
			toolbar: toolbarOf(screen, found.id)
		})
	})
}
