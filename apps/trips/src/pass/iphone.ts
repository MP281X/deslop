import {Array, Function, Option} from 'effect'

import type {SFSymbol} from '@deslop/components/model'
import {Modifier} from '@deslop/components/native/modifiers'
import {countedSection, linkRow, list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LOADING, READY} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import type {BoardingPass, PassRow} from './screen.ts'

import {notCurrent} from '#flights/screen.ts'
import {stateColor} from '#home/iphone.ts'

// A row of the pass: its name, the line under it, its one number, and colour when it is wrong.
function passRow(scheme: Scheme, item: PassRow) {
	return {
		color: stateColor(scheme, item.status),
		id: item.id,
		name: item.name,
		subtitle: item.subtitle,
		value: Option.getOrUndefined(item.value),
		wrap: true
	}
}

function passList(screen: TripsScreen, theme: Theme, id: string, pass: BoardingPass) {
	const facts = [...pass.facts, ...pass.details]
	return list<never>(system, {
		key: `flight:${id}`,
		rows: [
			countedSection<never>(system, theme, 'journey', pass.airline, pass.line, [
				...Option.toArray(
					Option.map(pass.status, status =>
						row<never>(system, theme, {
							color: stateColor(theme.scheme, Option.fromUndefinedOr(status.problem)),
							id: 'status',
							name: status.text,
							value: Option.getOrUndefined(pass.countdown),
							wrap: true
						})
					)
				),
				row<never>(system, theme, {
					id: 'from',
					name: pass.from.name,
					subtitle: Option.getOrUndefined(Option.map(pass.from.was, time => `Booked for ${time}`)),
					value: pass.from.time,
					wrap: true
				}),
				...Array.map(pass.stops, (stop, index) =>
					row<never>(system, theme, {
						color: iphonePalettes[theme.scheme].ink2,
						id: `stop:${index}`,
						name: stop.name,
						value: stop.time,
						wrap: true
					})
				),
				row<never>(system, theme, {id: 'to', name: pass.to.name, value: pass.to.time, wrap: true})
			]),
			Array.isArrayNonEmpty(facts) &&
				section<never>(
					system,
					'facts',
					'Details',
					Array.map(facts, fact =>
						row<never>(system, theme, {id: fact.label, name: fact.label, value: fact.value, wrap: true})
					)
				),
			...Option.toArray(
				Option.map(pass.connection, found =>
					section<never>(
						system,
						'connection',
						'Next connection',
						// The onward leg opens over this one, so Back returns to it.
						linkRow<never>(system, theme, {...passRow(theme.scheme, found), opens: 'inside'}, el =>
							screen.connect(el, 'buttonPress', found.target)
						)
					)
				)
			),
			...Option.toArray(
				Option.map(pass.transfer, point =>
					linkRow<never>(
						system,
						theme,
						{id: 'distance', name: 'Check distance', opens: 'inside', subtitle: point.name, wrap: true},
						el => screen.checkDistance(el, 'buttonPress', point)
					)
				)
			),
			section<never>(
				system,
				'places',
				'Journey links',
				Array.map(pass.links, item =>
					linkRow<never>(
						system,
						theme,
						{id: item.id, name: item.name, opens: 'outside', subtitle: item.subtitle, wrap: true},
						el => screen.openUrl(el, 'buttonPress', item.url)
					)
				)
			),

			Array.isReadonlyArrayNonEmpty(pass.travellers) &&
				section<never>(
					system,
					'travellers',
					'Travellers',
					Array.map(pass.travellers, traveller => row<never>(system, theme, passRow(theme.scheme, traveller)))
				)
		]
	})
}

// A ticket kept on this iPhone opens with no connection; one not kept yet is fetched and kept when opened, and says so.
function ticketLabel(doc: BoardingPass['documents'][number], label: string) {
	return doc.saved ? label : `Download ${label}`
}

function ticketSymbol(doc: BoardingPass['documents'][number], symbol: SFSymbol) {
	return doc.saved ? symbol : ('icloud.and.arrow.down' satisfies SFSymbol)
}

const TICKET = [
	Modifier.cases.buttonStyle.make({style: 'glassProminent'}),
	Modifier.cases.buttonBorderShape.make({shape: 'capsule'})
]

// The leg open beside or over the list: the one chosen, else the next one or the most recent past trip.
export function detail(screen: TripsScreen, theme: Theme) {
	return Option.match(Option.all({board: screen.board, id: screen.defaultId}), {
		// With no leg, the list says so once; the detail beside it stays blank.
		onNone: () =>
			({
				content: () =>
					screen.missing &&
					unavailable<never>(system, {
						cause: 'This leg is no longer on the board.',
						symbol: 'questionmark.folder',
						title: 'Not Found'
					}),
				read: screen.loading ? LOADING : READY,
				title: ''
			}) satisfies ColumnOptions<never>,
		onSome: found =>
			({
				// The pass's primary action under the thumb: its ticket as a tinted glass capsule, or a menu of them when the booking printed several.
				bottom: Array.match(found.board.documents, {
					onEmpty: Function.constUndefined,
					onNonEmpty: documents =>
						documents.length === 1
							? screen.openDocument(
									system
										.Button<never>()
										.key('ticket')
										.prop('label', ticketLabel(documents[0], 'Ticket'))
										.prop('systemImage', ticketSymbol(documents[0], 'ticket'))
										.prop('modifiers', [...TICKET, Modifier.cases.tint.make({tint: iphonePalettes[theme.scheme].ink})]),
									'buttonPress',
									documents[0].id
								)
							: system
									.Menu<never>()
									.key('tickets')
									.prop('label', 'Tickets')
									.prop('systemImage', 'ticket')
									.prop('modifiers', [...TICKET, Modifier.cases.tint.make({tint: iphonePalettes[theme.scheme].ink})])
									.children(
										Array.map(documents, doc =>
											screen.openDocument(
												system
													.Button<never>()
													.key(doc.id)
													.prop('label', ticketLabel(doc, doc.label))
													.prop('systemImage', ticketSymbol(doc, doc.symbol)),
												'buttonPress',
												doc.id
											)
										)
									)
				}),
				content: () => passList(screen, theme, found.id, found.board),
				read: READY,
				// A saved board, or one kept through an outage, says so on every page it shows, the pass a push away from the list included.
				subtitle: notCurrent(screen),
				title: found.board.title,
				// Delete is the list row's swipe.
				toolbar: {actions: screen.detailToolbar, choose: screen.toolbar.choose}
			}) satisfies ColumnOptions<never>
	})
}
