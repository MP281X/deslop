import {Array, Function, Option} from 'effect'

import type {Html} from 'effect/ui/html'

import {deleteItem} from '@deslop/components/components'
import type {ToolbarOptions} from '@deslop/components/model'
import {READY} from '@deslop/components/panes'
import {ROW_OPEN} from '@deslop/components/web/menu'
import {headerActions, list, row, rowAction, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {TripsScreen} from '#app'

import {dayFacts} from './screen.ts'
import type {BoardingPass} from './screen.ts'

import {stateColor, tile} from '#home/web.ts'
import {TripsRoute, flightRoute} from '#itinerary/contract.ts'
import type {FlightRow} from '#itinerary/screen.ts'

// The mark of a leg's end: a train for a train, else a plane leaving or arriving.
function endMark(pass: BoardingPass, end: {readonly arriving: boolean}) {
	if (pass.train) return 'train.side.front.car' as const
	return end.arriving ? ('airplane.arrival' as const) : ('airplane.departure' as const)
}

// A leg's end: where it is and when, an airport by its code and city, a station by its name.
function place(h: Html.H<never>, pass: BoardingPass, at: BoardingPass['from'], end: {readonly arriving: boolean}) {
	return row(h, {
		id: end.arriving ? 'to' : 'from',
		mark: tile(h, endMark(pass, end)),
		name: pass.train || at.code === at.city ? at.name : `${at.code} · ${at.city}`,
		value: at.time
	})
}

// A flight as a row of a section: its name, its one number, and colour when it is wrong.
function flightLine(
	h: Html.H<never>,
	flight: FlightRow,
	name: string,
	link: Option.Option<NonNullable<Parameters<typeof row<never>>[1]['link']>>
) {
	return row(h, {
		color: stateColor(Option.map(flight.item.problem, problem => problem.status)),
		id: flight.item.id,
		link: Option.getOrUndefined(link),
		name,
		value: Option.getOrUndefined(flight.item.trailing)
	})
}

// The pass's page: how the leg stands, its two ends, saved tickets, the facts of the day, then the calls, the onward leg and who sits where.
function passList(h: Html.H<never>, screen: TripsScreen, pass: BoardingPass) {
	const facts = Array.map(dayFacts(pass).facts, fact => row(h, {id: fact.label, name: fact.label, value: fact.value}))
	return list(h, {
		columns: true,
		key: `flight:${Option.getOrElse(screen.defaultId, () => pass.headline)}`,
		rows: [
			...Option.toArray(
				Option.map(pass.status, state =>
					section(
						h,
						'status',
						'',
						row(h, {
							color: stateColor(Option.fromUndefinedOr(state.problem)),
							id: 'status',
							name: state.text,
							wrap: true
						})
					)
				)
			),
			section(h, 'route', '', [
				place(h, pass, pass.from, {arriving: false}),
				place(h, pass, pass.to, {arriving: true})
			]),
			Array.isReadonlyArrayNonEmpty(pass.documents) &&
				section(
					h,
					'tickets',
					'Ticket',
					Array.map(pass.documents, doc =>
						row(h, {
							action: rowAction(h, {disabled: screen.pending, hue: 'var(--design-accent-trips)', label: 'Open'}, el =>
								screen.openDocument(el, 'click', doc.id)
							),
							id: `doc:${doc.id}`,
							mark: tile(h, doc.mime === 'application/pdf' ? 'doc.text' : 'photo'),
							name: doc.label
						})
					)
				),
			Array.isReadonlyArrayNonEmpty(facts) &&
				section(h, 'facts', '', [
					...facts,
					...Option.toArray(
						Option.map(pass.aircraft, aircraft => row(h, {id: 'aircraft', name: 'Aircraft', value: aircraft}))
					)
				]),
			Array.isReadonlyArrayNonEmpty(pass.stops) &&
				section(
					h,
					'stops',
					'Stops',
					Array.map(pass.stops, stop => flightLine(h, stop, stop.item.title, Option.none()))
				),
			...Option.toArray(
				Option.map(pass.connection, found =>
					section(
						h,
						'then',
						'Then',
						// The onward leg opens over this one, so Back returns to it.
						flightLine(
							h,
							found,
							found.item.line,
							Option.map(found.target, target => ({
								href: TripsRoute.print(flightRoute(target)),
								open: link => screen.connect(link, ROW_OPEN, target)
							}))
						)
					)
				)
			),
			Array.isReadonlyArrayNonEmpty(pass.travellers) &&
				section(
					h,
					'travellers',
					'Travellers',
					Array.map(pass.travellers, traveller => flightLine(h, traveller, traveller.item.title, Option.none()))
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

// A detail with nothing to show: one centred line, or just the waiting while the board loads.
function unavailable(options: {readonly line: string; readonly loading: boolean}) {
	return {
		content: Function.constUndefined,
		read: {
			loading: options.loading,
			problem: Option.liftPredicate(options.line, line => line !== '' && !options.loading),
			retry: false
		},
		title: ''
	} satisfies ColumnOptions<never>
}

// The leg open beside or over the list: the one chosen, else the next one.
export function detail(h: Html.H<never>, screen: TripsScreen) {
	return Option.match(Option.all({board: screen.board, id: screen.defaultId}), {
		onNone: () => {
			if (screen.loading) return unavailable({line: '', loading: true})
			if (screen.missing) return unavailable({line: 'Not found', loading: false})
			return unavailable({line: '', loading: false})
		},
		onSome: found =>
			({
				content: () => passList(h, screen, found.board),
				controls: headerActions(h, toolbarOf(screen, found.id)),
				read: READY,
				subtitle: found.board.line,
				title: found.board.headline
			}) satisfies ColumnOptions<never>
	})
}
