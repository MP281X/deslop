import {Array, Function, Option, Predicate, String, Struct, pipe} from 'effect'

import {deleteItem} from '@deslop/components/components'
import type {SFSymbol} from '@deslop/components/model'
import {swipeRow} from '@deslop/components/native/commands'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {fact, linkRow, list, section} from '@deslop/components/native/pane'
import type {Leaf} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LOADING, READY} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import type {TripDetail} from './screen.ts'

import {detailAction, ticketActions} from '#home/screen.ts'
import type {Leg} from '#itinerary/screen.ts'
import {ticketContent} from '#tickets/iphone.ts'
import {Dialog} from '#workspace/screen.ts'

const TIME_WIDTH = 68
const TRACK = 36
const DIGITS = Modifier.cases.monospacedDigit.make({})
const LEADING = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
const SMALL = Modifier.cases.font.make({textStyle: Option.some('footnote')})
const BODY = Modifier.cases.font.make({textStyle: Option.some('subheadline')})
const HEADING = Modifier.cases.font.make({textStyle: Option.some('body'), weight: Option.some('semibold')})
const PLAIN = Modifier.cases.buttonStyle.make({style: 'plain'})

function text(value: string, modifiers: readonly Modifier[] = []) {
	return system.Text<never>().prop('text', value).prop('modifiers', modifiers)
}

function place(symbol: SFSymbol, label: string, value: string) {
	return system
		.Stack<never>()
		.prop('spacing', 4)
		.prop('modifiers', [
			Modifier.cases.accessibilityElement.make({children: 'ignore'}),
			Modifier.cases.accessibilityLabel.make({label: `${label} ${value}`})
		])
		.children(system.Image<never>().prop('systemName', symbol).prop('modifiers', [BODY]), text(value, [BODY, DIGITS]))
}

function timeline(screen: TripsScreen, theme: Theme, leg: Leg) {
	const palette = iphonePalettes[theme.scheme]
	const warning = Modifier.cases.foregroundStyle.make({style: palette.warning})
	const past = leg.past ? [SECONDARY] : []
	const inset = (theme.large ? 0 : TIME_WIDTH) + TRACK / 2
	const expanded = Array.contains(screen.expandedStops, leg.id)
	function currentValue(value: string, options: {readonly changed: boolean}, modifiers: readonly Modifier[] = []) {
		if (!options.changed) return text(value, modifiers)
		return text(value, [
			...modifiers,
			Modifier.cases.foregroundStyle.make({style: iphonePalettes.light.ink}),
			Modifier.cases.background.make({
				cornerRadius: Option.some(4),
				shape: Option.some('roundedRectangle'),
				style: palette.highlight
			}),
			Modifier.cases.accessibilityLabel.make({label: `Changed to ${value}`})
		])
	}
	function labelled(label: string, value: string, options: {readonly changed: boolean}) {
		return system
			.Stack<never>()
			.prop('alignment', 'firstTextBaseline')
			.prop('spacing', 4)
			.prop('modifiers', [Modifier.cases.accessibilityElement.make({children: 'combine'})])
			.children(
				text(label, [SMALL, SECONDARY]),
				currentValue(value, options, options.changed ? [SMALL, DIGITS] : [SMALL, DIGITS, SECONDARY])
			)
	}
	function station(name: string, url: string) {
		return screen.openUrl(
			system
				.Button<never>()
				.prop('label', name)
				.prop('modifiers', [
					PLAIN,
					HEADING,
					Modifier.cases.foregroundStyle.make({style: palette.progress}),
					Modifier.cases.accessibilityLabel.make({label: `Open ${name} in Apple Maps`}),
					Modifier.cases.frame.make({minHeight: Option.some(44)})
				]),
			'buttonPress',
			url
		)
	}
	function line(id: string, time: string, content: Leaf<never>) {
		const small = id !== 'from' && id !== 'to'
		const timeCell = currentValue(
			time,
			{changed: (id === 'from' && leg.departsChanged) || (id === 'to' && leg.arrivesChanged)},
			[
				DIGITS,
				...(small ? [SMALL, SECONDARY] : past),
				Modifier.cases.minimumScaleFactor.make({factor: 0.8}),
				Modifier.cases.lineLimit.make({limit: 1})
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
	const places = [
		...Option.toArray(Option.map(leg.carriage, value => place('train.side.front.car', 'Carriage', value))),
		...Option.toArray(Option.map(leg.seat, value => place('chair', 'Seat', value)))
	]
	const service = system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 6)
		.prop('modifiers', [LEADING, ...past])
		.children(
			(theme.large ? system.Column<never>().prop('alignment', 'leading') : system.Stack<never>())
				.prop('spacing', 12)
				.children(currentValue(leg.number, {changed: leg.numberChanged}, [BODY]), ...places),
			...Option.toArray(Option.map(leg.boarding, at => labelled('Boards', at, {changed: leg.boardingChanged}))),
			String.isNonEmpty(leg.state.text) &&
				text(leg.state.text, [SMALL, Modifier.cases.foregroundStyle.make({style: palette[leg.state.state]})]),
			Array.isReadonlyArrayNonEmpty(leg.stops) &&
				screen.toggleStops(
					system
						.Button<never>()
						.prop('label', `${leg.stops.length} ${leg.stops.length === 1 ? 'stop' : 'stops'}`)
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
						...Option.toArray(Option.map(leg.gate, gate => labelled(gate.label, gate.value, gate)))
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
						...Option.toArray(Option.map(leg.arrivalPlatform, value => labelled('Platform', value, {changed: false})))
					)
			),
			...Option.toArray(
				Option.map(leg.onward, change =>
					line('change', change.wait, text(change.instruction, [SMALL, change.tight ? warning : SECONDARY, LEADING]))
				)
			)
		)
	const ask = pipe(
		screen.dialog,
		Option.filter(Dialog.isAnyOf(['Delete'])),
		Option.filter(dialog => dialog.id === leg.id)
	)
	return swipeRow<never>(system, {
		actions: screen.local || screen.stale ? [] : [deleteItem(leg.id, {disabled: screen.pending})],
		choose: screen.legAction,
		confirmation: {
			action: 'Delete',
			asked: Option.exists(ask, dialog => !dialog.pending),
			confirm: (el, event) => screen.confirm(el, event, leg.id),
			dismiss: screen.dismiss,
			title: `Delete ${leg.number}?`
		},
		content: route,
		id: leg.id,
		pending: Option.exists(ask, Struct.get('pending'))
	})
}

function passList(screen: TripsScreen, theme: Theme, pass: TripDetail) {
	const only = pass.entries[0]
	if (
		!theme.large &&
		pass.entries.length === 1 &&
		Predicate.isNotUndefined(only) &&
		Array.isReadonlyArrayEmpty(pass.details) &&
		Array.isReadonlyArrayEmpty(pass.trackLinks) &&
		Array.isReadonlyArrayEmpty(pass.travellers) &&
		!Array.contains(screen.expandedStops, only.leg.id)
	) {
		return system
			.Column<never>()
			.key(`day:${pass.id}`)
			.prop('modifiers', [
				Modifier.cases.frame.make({maxWidth: Option.some(276)}),
				Modifier.cases.frame.make({maxHeight: Option.some(Infinity), maxWidth: Option.some(Infinity)})
			])
			.children(timeline(screen, theme, only.leg))
	}

	return list<never>(system, {
		key: `day:${pass.id}`,
		rows: [
			section<never>(
				system,
				'timeline',
				'',
				Array.map(pass.entries, entry => timeline(screen, theme, entry.leg))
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
							color: Option.getOrUndefined(Option.map(item.status, status => iphonePalettes[theme.scheme][status])),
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
						title: 'Not Found'
					}),
				read: screen.loading ? LOADING : READY,
				title: ''
			}) satisfies ColumnOptions<never>,
		onSome: pass =>
			({
				content: () => (screen.details ? passList(screen, theme, pass) : ticketContent(screen)),
				place: screen.detailPlace,
				read: READY,
				subtitle: !screen.details && Option.exists(screen.ticket, Struct.get('saved')) ? 'Saved offline' : undefined,
				title: screen.details
					? pass.title
					: Option.match(screen.ticket, {onNone: Function.constant('Choose a ticket'), onSome: doc => doc.label}),
				titleMenu:
					!screen.details && screen.tickets.length > 1 && Option.isSome(screen.ticket)
						? {choose: screen.legAction, items: ticketActions(screen)}
						: undefined,
				toolbar: {
					actions: Array.isReadonlyArrayNonEmpty(screen.tickets) ? [detailAction(screen)] : [],
					choose: screen.legAction
				}
			}) satisfies ColumnOptions<never>
	})
}
