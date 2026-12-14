import {Array, Function, Option, String, pipe} from 'effect'

import {deleteItem} from '@deslop/components/components'
import {Control} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {colors} from '@deslop/components/styles'
import {boardingPassHero} from '@deslop/components/web/hero'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import type {Target} from '@deslop/components/web/row'
import {headerActions, list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {TripsScreen} from '#app'

import {endCity, passFacts} from './screen.ts'
import type {BoardingPass, PassRow} from './screen.ts'

import {stateColor, tile} from '#home/web.ts'
import {TripsRoute, flightRoute} from '#itinerary/contract.ts'

// A row of the pass: its name, the line under it, its one number, and colour when it is wrong.
function passRow(h: WebHost, item: PassRow, target: Option.Option<Target<never>>) {
	const title = Row.Title(h, {text: item.name, tone: Option.getOrUndefined(item.status), wrap: true})
	return Row.Root(h, {key: item.id}).children(
		Row.Content(h, {target: Option.getOrUndefined(target)}).children(
			String.isEmpty(item.subtitle)
				? title
				: Row.Labels(h).children(title, Row.Line(h, {wrap: true}).children(item.subtitle)),
			pipe(
				item.value,
				Option.filter(String.isNonEmpty),
				Option.map(value => Row.Value(h, {text: value, wrap: true})),
				Option.getOrUndefined
			)
		)
	)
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
				hue: colors.accent.trips,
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
						Row.Root(h, {key: `doc:${doc.id}`}).children(
							Row.Content(h).children(
								tile(h, doc.mime === 'application/pdf' ? 'doc.text' : 'photo'),
								Row.Title(h, {text: doc.label})
							),
							screen
								.openDocument(Row.Action(h, {disabled: screen.pending, prominent: 'trips'}), 'click', doc.id)
								.children('Open')
						)
					)
				),
			section(
				h,
				'places',
				'Journey links',
				Array.map(pass.links, item =>
					Row.Root(h, {key: item.id}).children(
						Row.External(h, {href: item.url}).children(
							String.isEmpty(item.subtitle)
								? Row.Title(h, {text: item.name, wrap: true})
								: Row.Labels(h).children(
										Row.Title(h, {text: item.name, wrap: true}),
										Row.Line(h, {wrap: true}).children(item.subtitle)
									)
						)
					)
				)
			),

			Array.isReadonlyArrayNonEmpty(facts.details) &&
				section(
					h,
					'facts',
					'Details',
					Array.map(facts.details, fact =>
						Row.Root(h, {key: fact.label}).children(
							Row.Content(h).children(
								Row.Title(h, {text: fact.label}),
								!String.isEmpty(fact.value) && Row.Value(h, {text: fact.value})
							)
						)
					)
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
						Control.cases.Menu.make({
							id: 'more',
							items: [deleteItem(id, {disabled: screen.pending})],
							label: 'More',
							symbol: Option.some('ellipsis')
						})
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
function unavailable(read: PaneRead) {
	return {content: Function.constUndefined, read, title: ''} satisfies ColumnOptions<never>
}

// The leg open beside or over the list: the one chosen, else the next one or the most recent past trip.
export function detail(h: WebHost, screen: TripsScreen) {
	return Option.match(Option.all({board: screen.board, id: screen.defaultId}), {
		onNone: () => {
			if (screen.loading) return unavailable(LOADING)
			if (screen.missing) return unavailable(PaneRead.Failed({message: 'Not found', retry: false}))
			return unavailable(
				PaneRead.Failed({message: 'Add a booking, or paste or drop an image, PDF or Wallet pass here.', retry: false})
			)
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
