import {Array, Function, Number, Option} from 'effect'

import type {SFSymbol} from '@deslop/components/model'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {MARK_GAP, linkRow, list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {LOADING, READY} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import {headlineOf} from './screen.ts'
import type {BoardingPass, Moment, PassRow, Spot} from './screen.ts'

import {notCurrent} from '#flights/screen.ts'
import {stateColor} from '#home/iphone.ts'

// The time column's width, so each moment's station starts on one edge.
const TIME_WIDTH = 56
const TRACK = 20

// Stack time and station together at accessibility sizes, with the line to their left.
function timeline(theme: Theme, options: {readonly first: boolean; readonly last: boolean; readonly stop: boolean}) {
	return [
		...(theme.large ? [Modifier.cases.padding.make({leading: Option.some(TRACK)})] : []),
		Modifier.cases.timelineMark.make({...options, inset: (theme.large ? 0 : TIME_WIDTH) + TRACK / 2})
	]
}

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

const DIGITS = Modifier.cases.monospacedDigit.make({})
const LEADING = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})

function text(value: string, modifiers: readonly Modifier[]) {
	return system.Text<never>().prop('text', value).prop('modifiers', modifiers)
}

// Where to be at a moment, at its row's end: its symbol, then the gate or platform, amber once it moved, or the seats; VoiceOver hears what it is.
function spotOf(theme: Theme, spot: Spot) {
	return system
		.Stack<never>()
		.prop('spacing', 6)
		.prop('modifiers', [
			Modifier.cases.fixedSize.make({horizontal: true}),
			Modifier.cases.accessibilityElement.make({children: 'ignore'}),
			Modifier.cases.accessibilityLabel.make({label: `${spot.label}${spot.changed ? ' changed to' : ''} ${spot.value}`})
		])
		.children(
			system
				.Image<never>()
				.prop('systemName', spot.symbol)
				.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY]),
			text(spot.value, [
				Modifier.cases.font.make({textStyle: Option.some('body'), weight: Option.some('semibold')}),
				DIGITS,
				...(spot.changed ? [Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme].warning})] : [])
			])
		)
}

// A moment of the leg on its clock: its time, struck through beside the booked one once it moved, then its station or step, then where to be. A call on the way reads quieter.
function momentRow(theme: Theme, item: Moment, position: {readonly first: boolean; readonly last: boolean}) {
	const call = item.kind === 'call'
	const time = system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 0)
		.prop(
			'modifiers',
			theme.large
				? []
				: [Modifier.cases.frame.make({alignment: Option.some('leading'), width: Option.some(TIME_WIDTH)})]
		)
		.children(
			text(item.time, [
				Modifier.cases.font.make({
					textStyle: Option.some(call ? 'subheadline' : 'body'),
					weight: Option.some(call ? 'regular' : 'semibold')
				}),
				DIGITS,
				...(call ? [SECONDARY] : [])
			]),
			...Option.toArray(
				Option.map(item.was, was =>
					text(was, [
						Modifier.cases.font.make({textStyle: Option.some('footnote')}),
						SECONDARY,
						DIGITS,
						Modifier.cases.strikethrough.make({isActive: true, pattern: 'solid'})
					])
				)
			)
		)
	return (theme.large ? system.Column<never>().prop('alignment', 'leading') : system.Stack<never>())
		.key(item.id)
		.prop('spacing', theme.large ? 3 : TRACK)
		.prop('modifiers', timeline(theme, {...position, stop: true}))
		.children(
			time,
			text(item.name, [
				Modifier.cases.font.make({textStyle: Option.some(call ? 'subheadline' : 'body')}),
				...(call ? [SECONDARY] : []),
				LEADING
			]),
			...Option.toArray(Option.map(item.spot, spot => spotOf(theme, spot)))
		)
}

// The pass's page: its headline and what it counts down to, the leg on its clock under its operator, then the rest of what is known, the onward leg, links and who sits where.
function passList(screen: TripsScreen, theme: Theme, id: string, pass: BoardingPass) {
	const headline = headlineOf(pass)
	return list<never>(system, {
		key: `flight:${id}`,
		rows: [
			section<never>(system, 'itinerary', pass.airline, [
				...Option.toArray(
					Option.map(headline, found =>
						system
							.Column<never>()
							.key('status')
							.prop('alignment', 'leading')
							.prop('spacing', 2)
							.prop('modifiers', [Modifier.cases.rowAnchor.make({key: 'status'}), LEADING])
							.children(
								text(found.text, [
									Modifier.cases.font.make({textStyle: Option.some('headline')}),
									Modifier.cases.contentTransition.make({transitionType: 'numericText'}),
									...(found.state === 'inactive'
										? []
										: [Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme][found.state]})])
								]),
								...Option.toArray(
									Option.map(pass.countdown, countdown =>
										text(countdown, [
											Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
											SECONDARY,
											DIGITS,
											Modifier.cases.contentTransition.make({transitionType: 'numericText'})
										])
									)
								)
							)
					)
				),
				system
					.Column<never>()
					.key('route')
					.prop('spacing', 0)
					.prop('alignment', 'leading')
					.prop('modifiers', [Modifier.cases.rowAnchor.make({key: 'route'})])
					.children(
						...Array.flatMap(pass.moments, (item, index) => [
							momentRow(theme, item, {first: index === 0, last: index === Number.decrement(pass.moments.length)}),
							// Where the travellers sit when the departure does not say it, under its station: the coach, then the seats at the row's end.
							...(item.id === 'from'
								? Option.toArray(
										Option.map(pass.places, places =>
											system
												.Stack<never>()
												.key('places')
												.prop('spacing', MARK_GAP)
												.prop('modifiers', timeline(theme, {first: false, last: false, stop: false}))
												.children(
													text(
														Option.match(places.coach, {
															onNone: Function.constant(''),
															onSome: coach => `Coach ${coach}`
														}),
														[
															Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
															SECONDARY,
															LEADING,
															...(theme.large
																? []
																: [Modifier.cases.padding.make({leading: Option.some(TIME_WIDTH + TRACK)})])
														]
													),
													...Option.toArray(Option.map(places.seat, seat => spotOf(theme, seat)))
												)
										)
									)
								: [])
						])
					)
			]),
			Array.isReadonlyArrayNonEmpty(pass.details) &&
				section<never>(
					system,
					'facts',
					'Details',
					Array.map(pass.details, fact =>
						row<never>(system, theme, {id: fact.label, name: fact.label, value: fact.value})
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
				'Links',
				Array.map(pass.links, item =>
					linkRow<never>(
						system,
						theme,
						{
							id: item.id,
							mark: LogoTile<never>(system, {
								scheme: theme.scheme,
								symbol: item.id === 'track' ? 'bus' : 'mappin',
								tint: iphonePalettes[theme.scheme].ink2
							}),
							name: item.name,
							opens: 'outside',
							subtitle: item.subtitle,
							wrap: true
						},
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
				// The pass's primary action in the toolbar: its ticket as a tinted glass capsule, or a menu of them when the booking printed several.
				accessory: Array.match(found.board.documents, {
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
				subtitle: notCurrent(screen) ?? found.board.day,
				title: found.board.title,
				// Delete is the list row's swipe.
				toolbar: {actions: screen.detailToolbar, choose: screen.toolbar.choose}
			}) satisfies ColumnOptions<never>
	})
}
