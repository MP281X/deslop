import {Array, Function, Option, Struct} from 'effect'

import {deleteItem} from '@deslop/components/components'
import {Control} from '@deslop/components/model'
import {swipeRow} from '@deslop/components/native/commands'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {MARK_GAP, fact, list, section} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import {shareSection} from '#capture/iphone.ts'
import type {Itinerary, Leg} from '#itinerary/screen.ts'
import type {ProblemStatus} from '#itinerary/shared.ts'
import {Dialog} from '#workspace/screen.ts'

// A leg's colour, only when something is wrong with it.
export function stateColor(scheme: Scheme, status: Option.Option<ProblemStatus>) {
	return Option.match(status, {
		onNone: Function.constUndefined,
		onSome: found => (found === 'error' ? iphonePalettes[scheme].error : iphonePalettes[scheme].warning)
	})
}

const DIGITS = Modifier.cases.monospacedDigit.make({})
const SUBHEADLINE = Modifier.cases.font.make({textStyle: Option.some('subheadline')})
const LEADING = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})

function text(value: string, modifiers: readonly Modifier[]) {
	return system.Text<never>().prop('text', value).prop('modifiers', modifiers)
}

// A leg: its mode's mark carrying its state, its number over its two ends, then its departure over its current gate or platform, amber once it moved, or why it will not go. The departure takes its state's colour once late or failed.
function legRow(theme: Theme, leg: Leg, options: {readonly pending: boolean}) {
	const palette = iphonePalettes[theme.scheme]
	const failed = leg.state.state === 'error'
	const tone = failed ? palette.error : palette.warning
	// Each line keeps one line, shrinking a step before it shortens, so legs keep one height; at accessibility sizes everything wraps.
	const fit = theme.large
		? Array.empty<Modifier>()
		: [Modifier.cases.lineLimit.make({limit: 1}), Modifier.cases.minimumScaleFactor.make({factor: 0.83})]
	const names = system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 2)
		.prop('modifiers', [LEADING])
		.children(
			text(leg.number, [Modifier.cases.font.make({textStyle: Option.some('headline')}), ...fit]),
			text(leg.ends, [SUBHEADLINE, SECONDARY, ...fit])
		)
	const below = failed
		? Option.some(
				text(leg.state.text, [SUBHEADLINE, Modifier.cases.foregroundStyle.make({style: palette.error}), ...fit])
			)
		: Option.map(leg.gate, gate =>
				text(
					gate,
					leg.changed
						? [
								Modifier.cases.font.make({textStyle: Option.some('subheadline'), weight: Option.some('semibold')}),
								Modifier.cases.foregroundStyle.make({style: palette.warning}),
								DIGITS
							]
						: [SUBHEADLINE, SECONDARY, DIGITS]
				)
			)
	const end = system
		.Column<never>()
		.prop('alignment', theme.large ? 'leading' : 'trailing')
		.prop('spacing', 2)
		.prop('modifiers', theme.large ? [] : [Modifier.cases.fixedSize.make({horizontal: true})])
		.children(
			text(leg.departs, [
				Modifier.cases.font.make({textStyle: Option.some('body'), weight: Option.some('medium')}),
				DIGITS,
				...(failed || leg.late ? [Modifier.cases.foregroundStyle.make({style: tone})] : [])
			]),
			...Option.toArray(below)
		)
	return (theme.large ? system.Column<never>().prop('alignment', 'leading') : system.Stack<never>())
		.key(leg.id)
		.prop('spacing', MARK_GAP)
		.prop('modifiers', [
			Modifier.cases.rowAnchor.make({key: leg.id}),
			Modifier.cases.tag.make({tag: leg.id}),
			Modifier.cases.contentShape.make({shape: 'rectangle'}),
			Modifier.cases.accessibilityElement.make({children: 'combine'}),
			Modifier.cases.accessibilityLabel.make({label: leg.label}),
			...(options.pending
				? [Modifier.cases.opacity.make({value: 0.45}), Modifier.cases.disabled.make({disabled: true})]
				: Array.empty<Modifier>())
		])
		.children(
			LogoTile<never>(system, {
				scheme: theme.scheme,
				state: leg.state.state,
				// The row's label already says its state.
				symbol: leg.symbol
			}),
			names,
			end,
			options.pending && system.Progress<never>().key('pending')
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

// The trips list: shared bookings that need a look, a quiet line when nothing is ahead, then every travel day under its date, coming ones first. A swipe opens a leg's ticket or deletes it.
export function home(screen: TripsScreen, theme: Theme, flights: Itinerary, layout: ColumnLayout) {
	// The leg a delete asks about, from its own row, then waits on: it dims in place with a spinner until it goes.
	const asked = Option.filter(screen.dialog, Dialog.isAnyOf(['Delete']))
	return list<never>(system, {
		key: 'home',

		rows: [
			shareSection(screen, theme),
			flights.coming === 0 &&
				section<never>(
					system,
					'empty',
					'',
					fact<never>(system, theme, {
						id: 'empty',
						mark: LogoTile<never>(system, {scheme: theme.scheme, symbol: 'calendar'}),
						name: 'No upcoming trips'
					})
				),
			...Array.map(flights.sections, part =>
				section<never>(
					system,
					part.key,
					part.title,
					Array.map(part.legs, leg => {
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
								title: `Delete ${Option.match(ask, {onNone: () => leg.number, onSome: dialog => dialog.name})}?`
							},
							content: legRow(theme, leg, {pending}),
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
