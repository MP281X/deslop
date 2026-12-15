import {Array, Function, Option, String, Struct} from 'effect'

import {deleteItem} from '@deslop/components/components'
import {Control} from '@deslop/components/model'
import type {SFSymbol} from '@deslop/components/model'
import {swipeRow} from '@deslop/components/native/commands'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {MARK_GAP, countedSection, fact, list, segmentedMeter, opensMark, section} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import {line} from '#flights/shared.ts'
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
const DIGITS = Modifier.cases.monospacedDigit.make({})
const LEADING = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})

function text(value: string, modifiers: readonly Modifier[]) {
	return system.Text<never>().prop('text', value).prop('modifiers', modifiers)
}

// A warning beside what it is about: its glyph and words in the colour of how bad it is.
function alert(scheme: Scheme, found: LegNotice, symbol: SFSymbol = 'exclamationmark.triangle.fill') {
	const color = found.status === 'error' ? iphonePalettes[scheme].error : iphonePalettes[scheme].warning
	return system
		.Stack<never>()
		.prop('spacing', 4)
		.children(
			system
				.Image<never>()
				.prop('systemName', symbol)
				.prop('modifiers', [FOOTNOTE, Modifier.cases.foregroundStyle.make({style: color})]),
			text(found.text, [
				Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('semibold')}),
				Modifier.cases.foregroundStyle.make({style: color}),
				DIGITS
			])
		)
}

// A leg: its mode's mark carrying its state, where it leaves from and goes to, when it leaves and arrives, then its number, where it is boarded, how long it takes and the change after it. A problem, a moved post or a change that shrank is said under it in its colour.
function legRow(theme: Theme, leg: Leg, options: {readonly pending: boolean}) {
	const moved = Option.filter(leg.post, () => leg.changed)
	const tight = Option.filter(leg.onward, Struct.get('tight'))
	const footer = line([Option.some(leg.number), Option.filter(leg.post, () => !leg.changed), Option.some(leg.duration)])
	// The change after it on its own line, so the platforms it crosses are never cut.
	const change = Option.filter(leg.onward, found => !found.tight)
	const label = Array.join(
		Array.getSomes([
			Option.some(`${leg.departs} ${leg.from}, ${leg.arrives} ${leg.to}, ${leg.number}`),
			leg.post,
			Option.some(leg.duration),
			Option.map(leg.issue, Struct.get('text')),
			Option.map(leg.onward, Struct.get('text'))
		]),
		', '
	)
	// The stations keep one line each, shrinking a step before they shorten, so legs beside each other keep one height and a station stays whole beside a detail; the footer's facts take a second line before they are cut, and a warning keeps all its words. At accessibility sizes everything wraps.
	const fit = theme.large
		? Array.empty<Modifier>()
		: [Modifier.cases.lineLimit.make({limit: 1}), Modifier.cases.minimumScaleFactor.make({factor: 0.83})]
	const facts = theme.large ? Array.empty<Modifier>() : [Modifier.cases.lineLimit.make({limit: 2})]
	const ends = [
		text(theme.large ? `${leg.departs}  ${leg.from}` : leg.from, [DIGITS, ...fit]),
		text(theme.large ? `${leg.arrives}  ${leg.to}` : leg.to, [
			Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
			SECONDARY,
			DIGITS,
			...fit
		])
	]
	const times = system
		.Column<never>()
		.prop('alignment', 'trailing')
		.prop('spacing', 2)
		.prop('modifiers', [Modifier.cases.fixedSize.make({horizontal: true})])
		.children(
			text(leg.departs, [Modifier.cases.font.make({textStyle: Option.some('headline')}), DIGITS]),
			text(leg.arrives, [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY, DIGITS])
		)
	// The ends beside their times, then the footer and any warning across both, so the footer keeps one line on the folded width.
	const route = system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 2)
		.prop('modifiers', [LEADING])
		.children(
			...(theme.large
				? ends
				: [
						system
							.Stack<never>()
							.prop('spacing', MARK_GAP)
							.children(
								system
									.Column<never>()
									.prop('alignment', 'leading')
									.prop('spacing', 2)
									.prop('modifiers', [LEADING])
									.children(...ends),
								times
							)
					]),
			text(footer, [FOOTNOTE, SECONDARY, DIGITS, ...facts]),
			...Option.toArray(Option.map(change, found => text(found.text, [FOOTNOTE, SECONDARY, DIGITS, ...facts]))),
			...Option.toArray(Option.map(leg.issue, found => alert(theme.scheme, found))),
			...Option.toArray(Option.map(moved, post => alert(theme.scheme, {status: 'warning', text: post}))),
			...Option.toArray(Option.map(tight, found => alert(theme.scheme, {status: 'warning', text: found.text}, 'clock')))
		)
	return (theme.large ? system.Column<never>().prop('alignment', 'leading') : system.Stack<never>())
		.key(leg.id)
		.prop('spacing', MARK_GAP)
		.prop('modifiers', [
			Modifier.cases.rowAnchor.make({key: leg.id}),
			Modifier.cases.tag.make({tag: leg.id}),
			Modifier.cases.contentShape.make({shape: 'rectangle'}),
			Modifier.cases.accessibilityElement.make({children: 'combine'}),
			Modifier.cases.accessibilityLabel.make({label}),
			...(options.pending
				? [Modifier.cases.opacity.make({value: 0.45}), Modifier.cases.disabled.make({disabled: true})]
				: Array.empty<Modifier>())
		])
		.children(
			LogoTile<never>(system, {
				scheme: theme.scheme,
				state: leg.state.state,
				// The row already spells out a warning or failure.
				stateLabel: leg.state.state === 'error' || leg.state.state === 'warning' ? undefined : leg.state.text,
				symbol: leg.symbol
			}),
			route,
			options.pending ? system.Progress<never>().key('pending') : opensMark<never>(system, 'inside')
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

// The trips list: a quiet line when nothing is ahead, then every journey under its day, route and length, coming ones first. Each journey is drawn once as a strip, then its legs, each with the change after it. A swipe opens a leg's ticket or deletes it.
export function home(screen: TripsScreen, theme: Theme, flights: Itinerary, layout: ColumnLayout) {
	// The leg a delete asks about, from its own row, then waits on: it dims in place with a spinner until it goes.
	const asked = Option.filter(screen.dialog, Dialog.isAnyOf(['Delete']))
	return list<never>(system, {
		key: 'home',
		meterRows: true,
		rows: [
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
				// The day's length keeps its words together, so a narrow header breaks before it, never inside it.
				countedSection<never>(
					system,
					theme,
					part.key,
					part.title,
					`${part.route} · ${String.replaceAll(part.duration, ' ', '\u00a0')}`,
					[
						segmentedMeter<never>()
							.key(`strip:${part.key}`)
							.prop(
								'segments',
								Array.map(part.legs, leg => ({
									end: leg.strip.start + leg.strip.width,
									start: leg.strip.start,
									tint: iphonePalettes[theme.scheme][leg.strip.done >= 1 ? 'healthy' : 'progress'],
									value: leg.strip.done
								}))
							),
						...Array.map(part.legs, leg => {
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
								content: legRow(theme, leg, {pending}),
								id: leg.id,
								pending,
								tint: iphonePalettes[theme.scheme].ink
							})
						})
					]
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
