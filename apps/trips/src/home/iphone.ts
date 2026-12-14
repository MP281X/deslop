import {Array, Function, Number, Option, Struct, pipe} from 'effect'

import {deleteItem} from '@deslop/components/components'
import {Control} from '@deslop/components/model'
import type {SFSymbol} from '@deslop/components/model'
import {swipeRow} from '@deslop/components/native/commands'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {countedSection, list, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import type {LegNotice, Itinerary, Leg} from '#itinerary/screen.ts'
import type {ProblemStatus} from '#itinerary/shared.ts'
import {Dialog} from '#workspace/screen.ts'

// A leg's colour, only when something is wrong with it.
export function stateColor(scheme: Scheme, status: Option.Option<ProblemStatus>) {
	return Option.match(status, {
		onNone: Function.constUndefined,
		onSome: found => (found === 'error' ? iphonePalettes[scheme].error : iphonePalettes[scheme].warning)
	})
}

const FOOTNOTE = Modifier.cases.font.make({textStyle: Option.some('footnote')})
const DECORATIVE = Modifier.cases.accessibilityHidden.make({hidden: true})
const DIGITS = Modifier.cases.monospacedDigit.make({})

function text(value: string, modifiers: readonly Modifier[]) {
	return system.Text<never>().prop('text', value).prop('modifiers', modifiers)
}

function tone(scheme: Scheme, status: ProblemStatus) {
	return status === 'error' ? iphonePalettes[scheme].error : iphonePalettes[scheme].warning
}

// A warning beside what it is about: its glyph and words in the colour of how bad it is.
function alert(scheme: Scheme, found: LegNotice, symbol: SFSymbol = 'exclamationmark.triangle.fill') {
	const color = tone(scheme, found.status)
	return system
		.Stack<never>()
		.prop('spacing', 4)
		.children(
			system
				.Image<never>()
				.prop('systemName', symbol)
				.prop('modifiers', [
					Modifier.cases.font.make({textStyle: Option.some('footnote')}),
					Modifier.cases.foregroundStyle.make({style: color})
				]),
			text(found.text, [
				Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('semibold')}),
				Modifier.cases.foregroundStyle.make({style: color}),
				DIGITS
			])
		)
}

// Every leg row is selected by its leg, and dims with a spinner while its delete is on its way.
function rowModifiers(id: string, options: {readonly pending: boolean}) {
	return [
		Modifier.cases.tag.make({tag: id}),
		Modifier.cases.contentShape.make({shape: 'rectangle'}),
		...(options.pending
			? [Modifier.cases.opacity.make({value: 0.45}), Modifier.cases.disabled.make({disabled: true})]
			: Array.empty<Modifier>())
	]
}

function legRow(theme: Theme, leg: Leg, change: Leg['transfer'], options: {readonly pending: boolean}) {
	const label = Array.join(
		Array.getSomes([
			Option.some(`${leg.departs} ${leg.from}, ${leg.arrives} ${leg.to}, ${leg.number}`),
			leg.post,
			Option.map(leg.issue, Struct.get('text')),
			Option.map(change, Struct.get('text'))
		]),
		', '
	)
	const times = system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 2)
		.children(
			text(leg.departs, [Modifier.cases.font.make({textStyle: Option.some('headline')}), DIGITS]),
			text(leg.arrives, [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY, DIGITS])
		)
	const stations = system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 2)
		.children(
			text(theme.large ? `${leg.departs}  ${leg.from}` : leg.from, [DIGITS]),
			text(theme.large ? `${leg.arrives}  ${leg.to}` : leg.to, [
				Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
				SECONDARY,
				DIGITS
			])
		)
	const number = text(leg.number, [SECONDARY, Modifier.cases.fixedSize.make({horizontal: !theme.large})])
	const route = system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 2)
		.children(
			theme.large
				? stations
				: system
						.Stack<never>()
						.prop('alignment', 'top')
						.prop('spacing', 8)
						.children(stations, system.Spacer<never>().prop('minLength', 0), number),
			theme.large && number,
			...Option.toArray(
				Option.map(leg.post, post =>
					leg.changed ? alert(theme.scheme, {status: 'warning', text: post}) : text(post, [FOOTNOTE, SECONDARY])
				)
			),
			...Option.toArray(Option.map(leg.issue, found => alert(theme.scheme, found))),
			...Option.toArray(
				Option.map(change, found =>
					found.tight
						? alert(theme.scheme, {status: 'warning', text: found.text})
						: text(found.text, [FOOTNOTE, SECONDARY])
				)
			)
		)
	return system
		.Stack<never>()
		.key(leg.id)
		.prop('spacing', 12)
		.prop('modifiers', [...rowModifiers(leg.id, options), Modifier.cases.accessibilityLabel.make({label})])
		.children(
			system
				.Stack<never>()
				.prop('alignment', 'top')
				.prop('spacing', 12)
				.children(!theme.large && times.prop('modifiers', [Modifier.cases.fixedSize.make({horizontal: true})]), route),
			options.pending
				? system.Progress<never>()
				: system
						.Image<never>()
						.prop('systemName', 'chevron.forward')
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('semibold')}),
							Modifier.cases.foregroundStyle.make({style: {hierarchical: 'tertiary'}}),
							DECORATIVE
						])
		)
}

// What a swipe or a long press on a leg offers: its ticket first while the leg is ahead, so a full swipe opens it, then Delete while the board takes writes.
function legActions(screen: TripsScreen, leg: Leg) {
	return [
		...Option.toArray(
			Option.map(leg.ticket, ticket =>
				Control.cases.Command.make({id: `ticket:${ticket}`, label: 'Ticket', symbol: Option.some('ticket')})
			)
		),
		// The saved board, or the live one kept through an outage, takes no writes.
		...(screen.local || screen.stale ? [] : [deleteItem(leg.id, {disabled: false})])
	]
}

// Each change belongs to the leg that arrives into it. Swiping that row still opens its ticket.
export function home(screen: TripsScreen, theme: Theme, flights: Itinerary, layout: {readonly beside: boolean}) {
	// The leg a delete asks about, from its own row, then waits on: it dims in place with a spinner until it goes.
	const asked = Option.filter(screen.dialog, Dialog.isAnyOf(['Delete']))
	return list<never>(system, {
		key: 'home',
		rows: [
			flights.coming === 0 && section<never>(system, 'empty', '', text('No upcoming trips', [SECONDARY])),
			...Array.map(flights.sections, part =>
				countedSection<never>(
					system,
					theme,
					part.key,
					part.title,
					`${part.route} · ${part.duration}`,
					Array.map(part.legs, (leg, index) => {
						const ask = Option.filter(asked, dialog => dialog.id === leg.id)
						const pending = Option.exists(ask, Struct.get('pending'))
						return swipeRow(system, {
							actions: legActions(screen, leg),
							choose: screen.legAction,
							confirmation: {
								action: 'Delete',
								asked: Option.exists(ask, dialog => !dialog.pending),
								confirm: (el, event) => screen.confirm(el, event, leg.id),
								dismiss: screen.dismiss,
								title: `Delete ${Option.match(ask, {onNone: () => leg.name, onSome: dialog => dialog.name})}?`
							},
							content: legRow(
								theme,
								leg,
								pipe(part.legs, Array.get(Number.increment(index)), Option.flatMap(Struct.get('transfer'))),
								{pending}
							),
							id: leg.id,
							pending,
							tint: iphonePalettes[theme.scheme].ink
						})
					})
				)
			)
		],
		// Beside the open detail, the leg it shows is selected before any tap.
		selection: {
			id: shownItem<string>({beside: layout.beside, chosen: screen.selection.id, opensOn: screen.defaultId}),
			select: screen.chosen
		}
	})
}
