import {Array, Function, Option} from 'effect'

import {deleteItem} from '@deslop/components/components'
import type {ToolbarOptions} from '@deslop/components/model'
import {READY} from '@deslop/components/panes'
import {boardingPassHero} from '@deslop/components/web/hero'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {headerActions, list, row, rowAction, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {TripsScreen} from '#app'

import {endCity, passFacts} from './screen.ts'
import type {BoardingPass, PassRow} from './screen.ts'

import {stateColor, tile} from '#home/web.ts'
import {TripsRoute, flightRoute} from '#itinerary/contract.ts'

// A row of the pass: its name, the line under it, its one number, and colour when it is wrong.
function passRow(
	h: WebHost,
	item: PassRow,
	link: Option.Option<NonNullable<Parameters<typeof row<never>>[1]['link']>>
) {
	return row(h, {
		color: stateColor(item.status),
		id: item.id,
		link: Option.getOrUndefined(link),
		name: item.name,
		subtitle: item.subtitle,
		value: Option.getOrUndefined(item.value),
		wrap: true
	})
}

// The pass's page: boarding pass hero at top, saved tickets, remaining facts, then the calls, the onward leg and who sits where.
function passList(h: WebHost, screen: TripsScreen, id: string, pass: BoardingPass) {
	const facts = passFacts(pass, 4)
	return list(h, {
		columns: true,
		key: `flight:${id}`,
		rows: [
			boardingPassHero(h, {
				carrier: pass.airline,
				facts: facts.strip,
				from: {city: endCity(pass, pass.from), code: pass.from.code, time: pass.from.time},
				hue: 'var(--design-accent-trips)',
				mark: tile(h, pass.symbol),
				status: Option.getOrUndefined(
					Option.map(pass.status, state => ({
						color: stateColor(Option.fromUndefinedOr(state.problem)),
						text: state.text
					}))
				),
				to: {city: endCity(pass, pass.to), code: pass.to.code, time: pass.to.time}
			}),
			...Option.toArray(
				Option.map(pass.connection, found =>
					section(
						h,
						'connection',
						'Next connection',
						// The onward leg opens over this one, so Back returns to it.
						passRow(
							h,
							found,
							Option.some({
								href: TripsRoute.print(flightRoute(found.target)),
								open: link => screen.connect(link, ROW_OPEN, found.target)
							})
						)
					)
				)
			),
			// The page keeps no ticket files, so the saved board offers none.
			!screen.local &&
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
			Array.isReadonlyArrayNonEmpty(pass.otherLegs) &&
				section(
					h,
					'day',
					'Other legs',
					Array.map(pass.otherLegs, leg =>
						passRow(
							h,
							leg,
							Option.some({
								href: TripsRoute.print(flightRoute(leg.id)),
								open: link => screen.connect(link, ROW_OPEN, leg.id)
							})
						)
					)
				),
			section(
				h,
				'places',
				'Journey links',
				Array.map(pass.links, item =>
					row(h, {
						id: item.id,
						link: {href: item.url, open: link => link},
						name: item.name,
						subtitle: item.subtitle,
						wrap: true
					})
				)
			),

			Array.isReadonlyArrayNonEmpty(facts.details) &&
				section(
					h,
					'facts',
					'Details',
					Array.map(facts.details, fact => row(h, {id: fact.label, name: fact.label, value: fact.value}))
				),
			Array.isReadonlyArrayNonEmpty(pass.stops) &&
				section(
					h,
					'stops',
					'Intermediate stops',
					Array.map(pass.stops, stop => passRow(h, stop, Option.none()))
				),
			Array.isReadonlyArrayNonEmpty(pass.travellers) &&
				section(
					h,
					'travellers',
					'Travellers',
					Array.map(pass.travellers, traveller => passRow(h, traveller, Option.none()))
				)
		]
	})
}

// The detail's toolbar: the way to the airport, and Delete under a menu while the board is live.
function toolbarOf(screen: TripsScreen, id: string) {
	return {
		actions: [
			...screen.detailToolbar,
			...(screen.local || screen.stale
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
		read: {loading: options.loading, problem: Option.liftPredicate(options.line, () => !options.loading), retry: false},
		title: ''
	} satisfies ColumnOptions<never>
}

// The leg open beside or over the list: the one chosen, else the next one or the most recent past trip.
export function detail(h: WebHost, screen: TripsScreen) {
	return Option.match(Option.all({board: screen.board, id: screen.defaultId}), {
		onNone: () => {
			if (screen.loading) return unavailable({line: '', loading: true})
			if (screen.missing) return unavailable({line: 'Not found', loading: false})
			return unavailable({line: 'Add a booking, or paste or drop an image, PDF or Wallet pass here.', loading: false})
		},
		onSome: found =>
			({
				content: () => passList(h, screen, found.id, found.board),
				controls: headerActions(h, toolbarOf(screen, found.id)),
				read: READY,
				subtitle: found.board.line,
				title: found.board.title
			}) satisfies ColumnOptions<never>
	})
}
