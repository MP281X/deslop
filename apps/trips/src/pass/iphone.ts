import {Array, Duration, Function, Option, String, Struct, pipe} from 'effect'

import {confirmTitle, deleteItem, DELETE} from '@deslop/components/components'
import {NOT_FOUND, STATUS, spanOf} from '@deslop/components/format'
import {swipeRow} from '@deslop/components/native/commands'
import {text} from '@deslop/components/native/grouped'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {
	MONO_LINE,
	MONO_VALUE,
	fact,
	linkRow,
	list,
	rowAction,
	section,
	statusChip
} from '@deslop/components/native/pane'
import type {Leaf} from '@deslop/components/native/pane'
import {routeStrip} from '@deslop/components/native/route'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LOADING, READY} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {iphonePalettes} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import {deleteActions, deleteImpact} from './screen.ts'
import type {TripDetail} from './screen.ts'

import {PLACE_WORDS} from '#flights/shared.ts'
import {DAY_TITLE, changedTo, routeOfDay, ticketNote, TRIPS_WORDS} from '#home/screen.ts'
import {TIGHT_CHANGE} from '#itinerary/screen.ts'
import type {Leg} from '#itinerary/screen.ts'
import {postShort, postWas} from '#itinerary/shared.ts'
import {dayTicketView, listedTickets, ticketContent, ticketRows} from '#tickets/iphone.ts'
import {Dialog} from '#workspace/screen.ts'

// While the day loads its title is the noun it will name, so the header never stands empty.

const TIME_WIDTH = 68
const TRACK = 36
const LEADING = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
const SMALL = Modifier.cases.font.make({textStyle: Option.some('footnote')})
const HEADING = Modifier.cases.font.make({textStyle: Option.some('body'), weight: Option.some('semibold')})
const CLOCK = Modifier.cases.font.make({design: Option.some('monospaced'), textStyle: Option.some('body')})
const PLAIN = Modifier.cases.buttonStyle.make({style: 'plain'})
const ONE_LINE = Modifier.cases.lineLimit.make({limit: 1})

// A tight change's instruction with its own chip, as the web's timeline draws it; at accessibility sizes the chip goes under it, as the line itself stacks.
function tightChange(theme: Theme, instruction: string) {
	return (theme.large ? system.Column<never>().prop('alignment', 'leading') : system.Stack<never>())
		.prop('spacing', 6)
		.children(
			text(instruction, [SMALL, SECONDARY, LEADING]),
			statusChip<never>(system, theme.scheme, 'warning', TIGHT_CHANGE)
		)
}

function timeline(screen: TripsScreen, theme: Theme, leg: Leg) {
	const palette = iphonePalettes[theme.scheme]
	const warning = Modifier.cases.foregroundStyle.make({style: palette.warning})
	const past = leg.past ? [SECONDARY] : []
	const inset = (theme.large ? 0 : TIME_WIDTH) + TRACK / 2
	// A value that moved in the warning ink, as the board's row draws it, and says so to VoiceOver.
	function current(value: string, options: {readonly changed: boolean}, modifiers: readonly Modifier[]) {
		if (!options.changed) return text(value, modifiers)
		return text(value, [
			...Array.filter(modifiers, modifier => modifier !== SECONDARY),
			warning,
			Modifier.cases.accessibilityLabel.make({label: changedTo(value)})
		])
	}
	// A gate or platform in a board's short form, `P9`; one that moved is the board's warning chip, `P6 was P4`.
	function post(label: string, value: string, options: {readonly previous: Option.Option<string>}) {
		return Option.match(options.previous, {
			onNone: () =>
				text(postShort(label, value), [
					MONO_LINE,
					SECONDARY,
					ONE_LINE,
					Modifier.cases.accessibilityLabel.make({label: `${label} ${value}`})
				]),
			onSome: previous =>
				statusChip<never>(
					system,
					theme.scheme,
					'warning',
					postWas(label, previous, value),
					`${label} ${changedTo(value)}`
				)
		})
	}
	// The station's name opens it in Maps; the timeline's dot already marks the place, so the name carries no pin of its own.
	function station(name: string, url: string) {
		return screen.openUrl(
			system
				.Button<never>()
				.prop('modifiers', [
					PLAIN,
					Modifier.cases.accessibilityLabel.make({label: PLACE_WORDS.maps(name)}),
					// Tall enough to tap, without pushing its platform a line away from it.
					Modifier.cases.frame.make({minHeight: Option.some(32)})
				])
				.children(text(name, [HEADING, Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}})])),
			'buttonPress',
			url
		)
	}
	function line(id: string, time: string, content: Leaf<never>) {
		const small = id !== 'from' && id !== 'to'
		const timeCell = current(
			time,
			{changed: (id === 'from' && leg.departsChanged) || (id === 'to' && leg.arrivesChanged)},
			[
				...(small ? [MONO_LINE, SECONDARY] : [CLOCK, ...past]),
				Modifier.cases.minimumScaleFactor.make({factor: 0.8}),
				ONE_LINE
			]
		)
		const column = system
			.Column<never>()
			.prop('alignment', theme.large ? 'leading' : 'trailing')
			.prop(
				'modifiers',
				theme.large
					? []
					: [Modifier.cases.frame.make({alignment: Option.some('trailing'), width: Option.some(TIME_WIDTH)})]
			)
			.children(timeCell)
		return (
			theme.large
				? system.Column<never>().prop('alignment', 'leading')
				: system.Stack<never>().prop('alignment', 'firstTextBaseline')
		)
			.key(id)
			.prop('spacing', theme.large ? 4 : TRACK)
			.prop('modifiers', [
				...(theme.large ? [Modifier.cases.padding.make({leading: Option.some(TRACK)})] : []),
				...(id === 'change'
					? []
					: [
							Modifier.cases.timelineMark.make({first: id === 'from', inset, last: id === 'to', stop: id !== 'service'})
						])
			])
			.children(column, content)
	}
	// Where the travellers sit as a board prints it, `C8 · 7B`.
	const places = Array.getSomes([Option.map(leg.carriage, carriage => `C${carriage}`), leg.seat])
	// How late it runs as a board prints it, `+12 min`.
	const late = pipe(
		leg.late,
		Option.filter(minutes => minutes >= 1),
		Option.map(minutes => `+${spanOf(Duration.minutes(minutes))}`)
	)
	const service = system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 6)
		.prop('modifiers', [LEADING, ...past])
		.children(
			// The service and its places on one line; at accessibility sizes each takes its own.
			(theme.large
				? system.Column<never>().prop('alignment', 'leading')
				: system.Stack<never>().prop('alignment', 'firstTextBaseline')
			)
				.prop('spacing', 0)
				.prop('modifiers', [
					Modifier.cases.accessibilityElement.make({children: 'ignore'}),
					// Read as words, without the separator drawn between them.
					Modifier.cases.accessibilityLabel.make({
						label: Array.join(
							[
								leg.numberChanged ? changedTo(leg.number) : leg.number,
								...Option.toArray(Option.map(leg.carriage, PLACE_WORDS.coach)),
								...Option.toArray(Option.map(leg.seat, seat => `Seat ${seat}`))
							],
							', '
						)
					})
				])
				.children(
					current(leg.number, {changed: leg.numberChanged}, [MONO_VALUE, ONE_LINE]),
					Array.isReadonlyArrayNonEmpty(places) &&
						text(theme.large ? Array.join(places, ' · ') : ` · ${Array.join(places, ' · ')}`, [MONO_VALUE, SECONDARY])
				),
			// When boarding starts beside its name, such as Boards 20:30.
			...Option.toArray(
				Option.map(leg.boarding, at =>
					system
						.Stack<never>()
						.prop('alignment', 'firstTextBaseline')
						.prop('spacing', 4)
						.prop('modifiers', [Modifier.cases.accessibilityElement.make({children: 'combine'})])
						.children(
							text('Boards', [SMALL, SECONDARY]),
							current(at, {changed: leg.boardingChanged}, [MONO_LINE, SECONDARY, ONE_LINE])
						)
				)
			),
			...Option.toArray(Option.map(late, words => text(words, [SMALL, warning]))),
			String.isNonEmpty(leg.state.text) && statusChip<never>(system, theme.scheme, leg.state.state, leg.state.text)
		)
	const route = system
		.Column<never>()
		.key(leg.id)
		.prop('spacing', 0)
		.prop('alignment', 'leading')
		.prop('modifiers', [Modifier.cases.rowAnchor.make({key: leg.id})])
		.children(
			line(
				'from',
				leg.departs,
				system
					.Column<never>()
					.prop('alignment', 'leading')
					.prop('spacing', 2)
					.prop('modifiers', [LEADING])
					.children(
						station(leg.from, leg.fromMapUrl),
						...Option.toArray(Option.map(leg.gate, gate => post(gate.label, gate.value, gate)))
					)
			),
			line('service', leg.duration, service),
			line(
				'to',
				leg.arrives,
				system
					.Column<never>()
					.prop('alignment', 'leading')
					.prop('spacing', 2)
					.prop('modifiers', [LEADING])
					.children(
						station(leg.to, leg.toMapUrl),
						...Option.toArray(
							Option.map(leg.arrivalPlatform, value => post('Platform', value, {previous: Option.none()}))
						)
					)
			),
			...Option.toArray(
				Option.map(leg.onward, change =>
					line(
						'change',
						change.wait,
						// A tight change says so in its own chip beside the instruction, as the web's timeline does.
						change.tight
							? tightChange(theme, String.replace(change.instruction, /^Platform /u, 'P'))
							: text(String.replace(change.instruction, /^Platform /u, 'P'), [SMALL, SECONDARY, LEADING])
					)
				)
			)
		)
	const ask = pipe(
		screen.dialog,
		Option.filter(Dialog.isAnyOf(['Delete'])),
		Option.filter(dialog => dialog.id === leg.id)
	)
	return swipeRow<never>(system, {
		actions: screen.local || screen.stale ? [] : [deleteItem(leg.id, {disabled: false})],
		choose: screen.legAction,
		confirmation: {
			action: DELETE.label,
			asked: Option.isSome(ask),
			confirm: (el, event) => screen.confirm(el, event, leg.id),
			dismiss: screen.dismiss,
			message: deleteImpact(leg.number),
			symbol: DELETE.symbol,
			title: confirmTitle(DELETE.label, leg.number)
		},
		content: route,
		id: leg.id
	})
}

// The open day: its trains down one timeline, each with its own swipe to delete, a change to a flight with its distance check, the day's ticket card, any ticket it does not show, then what the booking says and who travels.
function dayList(screen: TripsScreen, theme: Theme, pass: TripDetail) {
	const documents = listedTickets(screen)
	const day = Option.flatMap(screen.itinerary, Struct.get('selected'))
	return list<never>(system, {
		grouped: true,
		key: `day:${pass.id}`,
		rows: [
			...Option.toArray(
				pipe(
					day,
					Option.filter(found => found.legs.length > 1),
					Option.map(found =>
						section<never>(system, 'route', '', routeStrip<never>(theme.scheme, routeOfDay(found), `route:${pass.id}`))
					)
				)
			),
			section<never>(
				system,
				`day:${pass.id}`,
				'',
				Array.map(pass.entries, entry => timeline(screen, theme, entry.leg))
			),
			...Option.toArray(
				Option.map(dayTicketView(screen), view =>
					section<never>(
						system,
						'day-ticket',
						screen.dayTickets.length > 1
							? 'Tickets'
							: pipe(screen.dayTicket, Option.map(Struct.get('label')), Option.getOrElse(Function.constant('Ticket'))),
						view
					)
				)
			),
			...Array.flatMap(pass.entries, entry =>
				Option.toArray(
					Option.map(entry.transfer, point =>
						linkRow<never>(
							system,
							theme,
							{
								id: `distance:${entry.leg.id}`,
								name: 'Check distance',
								opens: 'inside',
								subtitle: point.name,
								wrap: true
							},
							el => screen.checkDistance(el, 'buttonPress', point)
						)
					)
				)
			),
			Array.isReadonlyArrayNonEmpty(documents) &&
				section<never>(
					system,
					'tickets',
					documents.length > 1 ? 'Tickets' : 'Ticket',
					ticketRows(screen, theme, documents)
				),
			Array.isReadonlyArrayNonEmpty(pass.details) &&
				section<never>(
					system,
					'facts',
					'',
					Array.map(pass.details, item =>
						fact<never>(system, theme, {id: item.id, name: item.label, value: item.value, wrap: true})
					)
				),
			...Array.map(pass.trackLinks, item =>
				linkRow<never>(system, theme, {id: item.id, name: item.name, opens: 'outside', wrap: true}, el =>
					screen.openUrl(el, 'buttonPress', item.url)
				)
			),
			Array.isReadonlyArrayNonEmpty(pass.travellers) &&
				section<never>(
					system,
					'travellers',
					'Travellers',
					Array.map(pass.travellers, item =>
						fact<never>(system, theme, {
							chip: Option.getOrUndefined(Option.map(item.status, state => ({label: STATUS.cancelled, state}))),
							id: item.id,
							name: item.name,
							subtitle: item.subtitle,
							value: Option.getOrUndefined(item.value),
							wrap: true
						})
					)
				),
			// A single train's Delete closes its day, as Calendar closes an event with its own: a labelled Delete beside the title would crowd it out of a folded bar, and its swipe alone goes unfound. It asks at the train's row.
			...pipe(
				Array.head(pass.entries),
				Option.filter(() => pass.entries.length === 1 && !screen.local && !screen.stale),
				Option.map(entry =>
					section<never>(system, 'delete', '', [
						rowAction<never>(
							system,
							{
								destructive: true,
								disabled: false,
								label: DELETE.label,
								spoken: `${DELETE.label} ${entry.leg.number}`,
								symbol: DELETE.symbol
							},
							el => screen.legAction(el, 'buttonPress', () => Option.some(entry.leg.id))
						)
					])
				),
				Option.toArray
			)
		]
	})
}

export function detail(screen: TripsScreen, theme: Theme) {
	return Option.match(screen.board, {
		onNone: () =>
			({
				content: () =>
					screen.missing &&
					unavailable<never>(system, {
						cause: 'This trip is no longer in Trips.',
						symbol: STATE_SYMBOLS.missing,
						title: NOT_FOUND
					}),
				read: screen.loading ? LOADING : READY,
				title: DAY_TITLE
			}) satisfies ColumnOptions<never>,
		// A train opens its day, named by its stations over its date, with its trains' Deletes in its toolbar's overflow; a ticket opens in the page's place, with Back to the day.
		onSome: pass => {
			const day = Option.flatMap(screen.itinerary, Struct.get('selected'))
			const title = Option.match(day, {onNone: () => DAY_TITLE, onSome: found => found.route})
			return {
				back: screen.ticketChosen
					? {label: title, press: (el, event) => screen.legAction(el, event, () => Option.some('page'))}
					: undefined,
				content: () => (screen.ticketChosen ? ticketContent(screen, theme) : dayList(screen, theme, pass)),
				place: screen.detailPlace,
				read: READY,
				subtitle: screen.ticketChosen
					? Option.getOrUndefined(Option.flatMap(screen.ticket, doc => ticketNote(screen, doc)))
					: Option.getOrUndefined(Option.map(day, found => Array.join(Array.dedupe([found.title, found.date]), ' · '))),
				title: screen.ticketChosen
					? Option.match(screen.ticket, {onNone: Function.constant(TRIPS_WORDS.chooseTicket), onSome: doc => doc.label})
					: title,
				// A single train's Delete ends its day's page; several go under the bar's overflow.
				toolbar:
					screen.ticketChosen || pass.entries.length < 2
						? undefined
						: {actions: deleteActions(pass.entries, {live: !screen.local && !screen.stale}), choose: screen.legAction}
			} satisfies ColumnOptions<never>
		}
	})
}
