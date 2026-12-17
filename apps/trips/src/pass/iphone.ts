import {Array, Function, Option, String, pipe} from 'effect'

import {deleteItem} from '@deslop/components/components'
import {countOf, NOT_FOUND, STATUS} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import {swipeRow} from '@deslop/components/native/commands'
import {text} from '@deslop/components/native/grouped'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {MONO_LINE, MONO_VALUE, fact, linkRow, list, section, statusChip} from '@deslop/components/native/pane'
import type {Leaf} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LOADING, READY} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import type {TripDetail} from './screen.ts'

import {PLACE_WORDS} from '#flights/shared.ts'
import {cardOf, changedTo, ticketActions, ticketNote, TRIPS_WORDS} from '#home/screen.ts'
import {TIGHT_CHANGE} from '#itinerary/screen.ts'
import type {Leg} from '#itinerary/screen.ts'
import {ticketContent, ticketRows} from '#tickets/iphone.ts'
import {Dialog} from '#workspace/screen.ts'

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
	const expanded = Array.contains(screen.expandedStops, leg.id)
	// A value that moved in the warning ink, as the board's row draws it, and says so to VoiceOver.
	function current(value: string, options: {readonly changed: boolean}, modifiers: readonly Modifier[]) {
		if (!options.changed) return text(value, modifiers)
		return text(value, [
			...Array.filter(modifiers, modifier => modifier !== SECONDARY),
			warning,
			Modifier.cases.accessibilityLabel.make({label: changedTo(value)})
		])
	}
	// A post or a time beside its name, such as Boards 20:30.
	function labelled(label: string, value: string, options: {readonly changed: boolean}) {
		return system
			.Stack<never>()
			.prop('alignment', 'firstTextBaseline')
			.prop('spacing', 4)
			.prop('modifiers', [Modifier.cases.accessibilityElement.make({children: 'combine'})])
			.children(text(label, [SMALL, SECONDARY]), current(value, options, [MONO_LINE, SECONDARY, ONE_LINE]))
	}
	// A gate or platform; one that moved is the board's warning chip.
	function post(label: string, value: string, options: {readonly changed: boolean}) {
		if (!options.changed) return labelled(label, value, options)
		return statusChip<never>(system, theme.scheme, 'warning', `${label} ${value}`, `${label} ${changedTo(value)}`)
	}
	function station(name: string, url: string) {
		return screen.openUrl(
			system
				.Button<never>()
				.prop('label', name)
				.prop('modifiers', [
					PLAIN,
					HEADING,
					Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}}),
					Modifier.cases.accessibilityLabel.make({label: PLACE_WORDS.maps(name)}),
					Modifier.cases.frame.make({minHeight: Option.some(44)})
				]),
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
	const places = Array.getSomes([Option.map(leg.carriage, PLACE_WORDS.coach), cardOf(leg).seat])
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
						label: Array.join([leg.numberChanged ? changedTo(leg.number) : leg.number, ...places], ', ')
					})
				])
				.children(
					current(leg.number, {changed: leg.numberChanged}, [MONO_VALUE, ONE_LINE]),
					Array.isReadonlyArrayNonEmpty(places) &&
						text(theme.large ? Array.join(places, ' · ') : ` · ${Array.join(places, ' · ')}`, [MONO_VALUE, SECONDARY])
				),
			...Option.toArray(Option.map(leg.boarding, at => labelled('Boards', at, {changed: leg.boardingChanged}))),
			String.isNonEmpty(leg.state.text) && statusChip<never>(system, theme.scheme, leg.state.state, leg.state.text),
			Array.isReadonlyArrayNonEmpty(leg.stops) &&
				screen.toggleStops(
					system
						.Button<never>()
						.prop('label', countOf(leg.stops.length, 'stop', 'stops'))
						.prop('systemImage', expanded ? 'chevron.down' : 'chevron.right')
						.prop('modifiers', [PLAIN, SMALL, SECONDARY]),
					'buttonPress',
					leg.id
				)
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
					.prop('modifiers', [LEADING])
					.children(
						station(leg.from, leg.fromMapUrl),
						...Option.toArray(Option.map(leg.gate, gate => post(gate.label, gate.value, gate)))
					)
			),
			line('service', leg.duration, service),
			...(expanded
				? Array.map(leg.stops, stop => line(stop.id, stop.time, text(stop.name, [SMALL, SECONDARY, LEADING])))
				: []),
			line(
				'to',
				leg.arrives,
				system
					.Column<never>()
					.prop('alignment', 'leading')
					.prop('modifiers', [LEADING])
					.children(
						station(leg.to, leg.toMapUrl),
						...Option.toArray(Option.map(leg.arrivalPlatform, value => post('Platform', value, {changed: false})))
					)
			),
			...Option.toArray(
				Option.map(leg.onward, change =>
					line(
						'change',
						change.wait,
						// A tight change says so in its own chip beside the instruction, as the web's timeline does.
						change.tight
							? tightChange(theme, change.instruction)
							: text(change.instruction, [SMALL, SECONDARY, LEADING])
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
			action: 'Delete',
			asked: Option.isSome(ask),
			confirm: (el, event) => screen.confirm(el, event, leg.id),
			dismiss: screen.dismiss,
			title: `Delete ${leg.number}?`
		},
		content: route,
		id: leg.id
	})
}

// The day's page: its legs on the timeline with each change's distance and the open leg's tickets, then its facts and who travels.
function passList(screen: TripsScreen, theme: Theme, pass: TripDetail) {
	return list<never>(system, {
		key: `day:${pass.id}`,
		rows: [
			// Each leg on the timeline, then how far the change after it is and, under the open leg, its tickets, so they show without a scroll.
			...Array.flatMap(pass.entries, entry => [
				section<never>(system, `leg:${entry.leg.id}`, '', timeline(screen, theme, entry.leg)),
				...Option.toArray(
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
				),
				Option.contains(screen.defaultId, entry.leg.id) &&
					Array.isReadonlyArrayNonEmpty(screen.tickets) &&
					section<never>(
						system,
						'tickets',
						pass.entries.length > 1 ? `${entry.leg.number} tickets` : 'Tickets',
						ticketRows(screen, theme)
					)
			]),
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
						cause: 'This trip is no longer on the board.',
						symbol: 'questionmark.folder',
						title: NOT_FOUND
					}),
				read: screen.loading ? LOADING : READY,
				title: ''
			}) satisfies ColumnOptions<never>,
		// A leg opens on its page; a ticket chosen there takes the page, with the way back to the trip.
		onSome: pass =>
			({
				content: () => (screen.ticketChosen ? ticketContent(screen, theme) : passList(screen, theme, pass)),
				place: screen.detailPlace,
				read: READY,
				subtitle: screen.ticketChosen
					? Option.getOrUndefined(Option.flatMap(screen.ticket, doc => ticketNote(screen, doc)))
					: undefined,
				title: screen.ticketChosen
					? Option.match(screen.ticket, {onNone: Function.constant(TRIPS_WORDS.chooseTicket), onSome: doc => doc.label})
					: pass.title,
				titleMenu:
					screen.ticketChosen && screen.tickets.length > 1 && Option.isSome(screen.ticket)
						? {choose: screen.legAction, items: ticketActions(screen)}
						: undefined,
				toolbar: {
					actions: screen.ticketChosen
						? [Control.cases.Command.make({id: 'page', label: 'Trip details', symbol: Option.some('info.circle')})]
						: [],
					choose: screen.legAction
				}
			}) satisfies ColumnOptions<never>
	})
}
