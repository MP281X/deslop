import {Array, Function, Option, Predicate, String, pipe} from 'effect'

import {deleteItem} from '@deslop/components/components'
import {Control} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import type {Target} from '@deslop/components/web/row'
import {headerActions, list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {TripsScreen} from '#app'

import type {BoardingPass, PassRow} from './screen.ts'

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

function stop(
	h: WebHost,
	point: {name: string; time: string},
	post = Option.none<string>(),
	was = Option.none<string>()
) {
	return h.div
		.class('trips-stop')
		.children(
			h.span.children(point.time),
			h.i.attr('aria-hidden', 'true'),
			h.span.children(
				point.name,
				...Option.toArray(Option.map(post, value => h.span.children(value))),
				...Option.toArray(Option.map(was, value => h.s.children(value)))
			)
		)
}

function passList(h: WebHost, screen: TripsScreen, id: string, pass: BoardingPass) {
	const platform = Array.findFirst(pass.facts, fact => fact.label === 'Platform')
	const facts = Array.filter([...pass.facts, ...pass.details], fact => fact.label !== 'Platform')
	return list(h, {
		key: `flight:${id}`,
		rows: [
			h.h2.class('trips-title').children(pass.from.name, ' → ', pass.to.name),
			h.div
				.class('trips-status')
				.children(
					pass.line,
					...Option.toArray(
						Option.map(pass.status, status =>
							h.span
								.attr('data-tone', status.problem)
								.children(
									' · ',
									Predicate.isNotUndefined(status.problem) && Icon(h, 'exclamationmark.triangle', 14),
									status.text
								)
						)
					),
					...Option.toArray(Option.map(pass.countdown, when => ` · ${when}`))
				),
			h.div.class('trips-stops').children(
				stop(
					h,
					pass.from,
					Option.map(platform, found => `Platform ${found.value}`),
					pass.from.was
				),
				Array.map(pass.stops, point => stop(h, point)),
				stop(h, pass.to)
			),
			h.dl.class('trips-facts').children(
				Array.flatMap(facts, fact => [h.dt.children(fact.label), h.dd.children(fact.value)]),
				!screen.local &&
					Array.flatMap(pass.documents, doc => [
						h.dt.children('Ticket'),
						h.dd.children(
							doc.label,
							screen
								.openDocument(
									h.button
										.class('split-button')
										.attrs({'aria-label': `Open ${doc.label}`, type: 'button'})
										.disabled(screen.pending),
									'click',
									doc.id
								)
								.children('Open')
						)
					]),
				h.dt.children('Maps'),
				h.dd.children(
					Array.map(pass.links, item =>
						h.a
							.key(item.id)
							.attrs({href: item.url, rel: 'noreferrer', target: '_blank', title: item.subtitle})
							.children(item.name, Icon(h, 'arrow.up.right', 14))
					)
				),
				pass.travellerCount > 0 && h.dt.children('Travellers'),
				pass.travellerCount > 0 && h.dd.children(String.String(pass.travellerCount))
			),
			...Option.toArray(
				Option.map(pass.connection, found =>
					section(
						h,
						'connection',
						'Next connection',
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
			Array.isReadonlyArrayNonEmpty(pass.travellers) &&
				section(
					h,
					'travellers',
					'Traveller details',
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
				subtitle: found.board.airline,
				title: found.board.title
			}) satisfies ColumnOptions<never>
	})
}
