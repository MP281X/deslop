import {String, Array, Function, Option, Predicate, Struct, pipe} from 'effect'

import {deleteItem} from '@deslop/components/components'
import {Control} from '@deslop/components/model'
import type {SFSymbol} from '@deslop/components/model'
import {swipeRow} from '@deslop/components/native/commands'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {list, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {ColumnAlignment} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import type {LegNotice, Itinerary, Leg, Next} from '#itinerary/screen.ts'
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
		Modifier.cases.rowAnchor.make({key: id}),
		Modifier.cases.tag.make({tag: id}),
		Modifier.cases.contentShape.make({shape: 'rectangle'}),
		...(options.pending
			? [Modifier.cases.opacity.make({value: 0.45}), Modifier.cases.disabled.make({disabled: true})]
			: Array.empty<Modifier>())
	]
}

// One end of the next leg: its code large, then its time with any delay beside it.
function end(theme: Theme, code: string, time: string, delay: Option.Option<string>, alignment: ColumnAlignment) {
	return system
		.Column<never>()
		.prop('alignment', alignment)
		.prop('spacing', 2)
		.children(
			text(code, [
				Modifier.cases.font.make({
					textStyle: Option.some(code.length > 4 ? 'title2' : 'largeTitle'),
					weight: Option.some('bold')
				}),
				Modifier.cases.fixedSize.make({horizontal: false})
			]),
			(theme.large ? system.Column<never>().prop('alignment', 'leading') : system.Stack<never>())
				.prop('spacing', 6)
				.children(
					text(time, [
						Modifier.cases.font.make({textStyle: Option.some('title3'), weight: Option.some('semibold')}),
						DIGITS,
						Modifier.cases.contentTransition.make({transitionType: 'numericText'})
					]),
					...Option.toArray(Option.map(delay, late => alert(theme.scheme, {status: 'warning', text: late}, 'clock')))
				)
		)
}

// A fact of the next leg on its strip: its glyph or word, then its value; a moved post shows the one it left struck through.
function fact(
	scheme: Scheme,
	key: string,
	label: {spoken: string; symbol?: SFSymbol; word?: string},
	value: string,
	options: {color?: string; was?: Option.Option<string>} = {}
) {
	return system
		.Stack<never>()
		.key(key)
		.prop('spacing', 5)

		.children(
			Predicate.isUndefined(label.symbol)
				? text(label.word ?? label.spoken, [FOOTNOTE, SECONDARY, DECORATIVE])
				: system
						.Image<never>()
						.prop('systemName', label.symbol)
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
							Modifier.cases.foregroundStyle.make({style: options.color ?? iphonePalettes[scheme].ink2}),
							DECORATIVE
						]),
			...Option.toArray(
				Option.map(options.was ?? Option.none(), was =>
					text(was, [FOOTNOTE, SECONDARY, Modifier.cases.strikethrough.make({isActive: true, pattern: 'solid'})])
				)
			),
			text(value, [
				Modifier.cases.accessibilityLabel.make({label: `${label.spoken} ${value}`}),
				Modifier.cases.font.make({textStyle: Option.some('body'), weight: Option.some('semibold')}),
				DIGITS,
				...(Predicate.isUndefined(options.color)
					? Array.empty<Modifier>()
					: [Modifier.cases.foregroundStyle.make({style: options.color})])
			])
		)
}

// The next leg told large: the day, number and carrier, the two ends with their times and any delay, a problem with it, then boarding, where it is boarded with the post it moved from, and where the travellers sit.
function nextCard(theme: Theme, next: Next, options: {readonly pending: boolean}) {
	const facts = [
		...Option.toArray(
			Option.map(next.boarding, time => fact(theme.scheme, 'boarding', {spoken: 'Boarding', word: 'Board'}, time))
		),
		...Option.toArray(
			Option.map(next.post, post =>
				fact(theme.scheme, 'post', {spoken: post.label, symbol: 'door.left.hand.open'}, post.value, {
					...(Option.isSome(post.was) && {color: iphonePalettes[theme.scheme].warning}),
					was: post.was
				})
			)
		),
		...Option.toArray(
			Option.map(next.places, places =>
				fact(
					theme.scheme,
					'places',
					{spoken: places.label, symbol: places.kind === 'seat' ? 'chair' : next.symbol},
					places.value
				)
			)
		)
	]
	return system
		.Column<never>()
		.key(`next:${next.id}`)
		.prop('alignment', 'leading')
		.prop('spacing', 12)
		.prop('modifiers', [
			Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)}),
			Modifier.cases.padding.make({bottom: Option.some(4), top: Option.some(4)}),
			...rowModifiers(next.id, options)
		])
		.children(
			theme.large
				? text(`${next.when} · ${next.number} · ${next.carrier}`, [
						FOOTNOTE,
						SECONDARY,
						Modifier.cases.fixedSize.make({horizontal: false})
					])
				: system
						.Stack<never>()
						.prop('spacing', 8)
						.children(
							text(next.when, [
								FOOTNOTE,
								SECONDARY,
								Modifier.cases.accessibilityLabel.make({
									label: `${next.when}, ${next.carrier} ${next.number}, ${next.from} to ${next.to}`
								})
							]),
							system.Spacer<never>().prop('minLength', 0),
							text(next.number, [
								DECORATIVE,
								Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('semibold')})
							]),
							text(next.carrier, [FOOTNOTE, SECONDARY, DECORATIVE, Modifier.cases.lineLimit.make({limit: 1})])
						),
			theme.large
				? system
						.Column<never>()
						.prop('alignment', 'leading')
						.prop('spacing', 10)
						.children(
							end(theme, next.from, next.departs, next.delay, 'leading'),
							end(theme, next.to, next.arrives, Option.none(), 'leading')
						)
				: system
						.Stack<never>()
						.prop('spacing', 10)
						.children(
							end(theme, next.from, next.departs, next.delay, 'leading'),
							system.Spacer<never>(),
							system
								.Image<never>()
								.prop('systemName', next.symbol)
								.prop('modifiers', [
									Modifier.cases.font.make({textStyle: Option.some('title3')}),
									Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme].ink})
								]),
							system.Spacer<never>(),
							end(theme, next.to, next.arrives, Option.none(), 'trailing')
						),
			...Option.toArray(Option.map(next.issue, found => alert(theme.scheme, found))),
			Array.isReadonlyArrayNonEmpty(facts) &&
				(theme.large
					? system.Column<never>().prop('alignment', 'leading').prop('spacing', 8)
					: system.Stack<never>().prop('spacing', 14)
				)
					.prop('modifiers', [
						Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)}),
						Modifier.cases.padding.make({all: Option.some(12)}),
						Modifier.cases.background.make({
							cornerRadius: Option.some(12),
							shape: Option.some('roundedRectangle'),
							style: iphonePalettes[theme.scheme].tile
						})
					])
					.children(facts)
		)
}

// The change before a leg, in the warning colour when it shrank; it opens nothing.
function transferLine(scheme: Scheme, id: string, transfer: NonNullable<Option.Option.Value<Leg['transfer']>>) {
	const color = transfer.tight ? iphonePalettes[scheme].warning : iphonePalettes[scheme].ink2
	return system
		.Stack<never>()
		.key(`transfer:${id}`)
		.prop('spacing', 6)
		.children(
			system
				.Image<never>()
				.prop('systemName', transfer.tight ? 'exclamationmark.triangle.fill' : 'clock')
				.prop('modifiers', [
					Modifier.cases.font.make({textStyle: Option.some('footnote')}),
					Modifier.cases.foregroundStyle.make({style: color})
				]),
			text(transfer.text, [
				Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('semibold')}),
				Modifier.cases.foregroundStyle.make({style: color})
			])
		)
}

function clock(value: string) {
	return text(value, [
		Modifier.cases.font.make({textStyle: Option.some('body'), weight: Option.some('medium')}),
		DIGITS
	])
}

// A coming or past leg in one line: when it leaves, how it travels, where it goes with its number and post, any problem, and when it arrives; at the largest sizes the parts stack.
function legRow(theme: Theme, leg: Leg, options: {readonly pending: boolean}) {
	const color = stateColor(theme.scheme, leg.status)
	const what = system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 2)
		.children(
			text(leg.name, [
				Modifier.cases.font.make({textStyle: Option.some('body'), weight: Option.some('semibold')}),
				...(Predicate.isUndefined(color)
					? Array.empty<Modifier>()
					: [Modifier.cases.foregroundStyle.make({style: color})])
			]),
			!String.isEmpty(leg.detail) &&
				text(leg.detail, [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY]),
			...Option.toArray(Option.map(leg.issue, found => alert(theme.scheme, found)))
		)
	const mark = system
		.Image<never>()
		.prop('systemName', leg.symbol)
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('body')}),
			Modifier.cases.foregroundStyle.make({style: color ?? iphonePalettes[theme.scheme].ink2})
		])
	const modifiers = [
		...rowModifiers(leg.id, options),
		Modifier.cases.accessibilityLabel.make({
			label: `${leg.name}, ${leg.departs} to ${leg.arrives}${String.isEmpty(leg.detail) ? '' : `, ${leg.detail}`}${Option.match(leg.issue, {onNone: Function.constant(''), onSome: found => `, ${found.text}`})}`
		})
	]
	if (theme.large) {
		return system
			.Column<never>()
			.key(leg.id)
			.prop('alignment', 'leading')
			.prop('spacing', 6)
			.prop('modifiers', modifiers)
			.children(
				system
					.Stack<never>()
					.prop('spacing', 8)
					.children(mark, clock(`${leg.departs}–${leg.arrives}`)),
				what
			)
	}
	return system
		.Stack<never>()
		.key(leg.id)
		.prop('spacing', 12)
		.prop('modifiers', modifiers)
		.children(
			system
				.Column<never>()
				.prop('alignment', 'leading')
				.prop('modifiers', [Modifier.cases.frame.make({alignment: Option.some('leading'), minWidth: Option.some(52)})])
				.children(clock(leg.departs)),
			mark,
			what,
			system.Spacer<never>().prop('minLength', 4),
			options.pending ? system.Progress<never>().key('pending') : text(leg.arrives, [SECONDARY, DIGITS])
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

// The trips list: the next leg large with the rest of its day under it, each change before its leg, then each later day's legs and the past ones in a line each. A swipe opens a leg's ticket or deletes it.
export function home(screen: TripsScreen, theme: Theme, flights: Itinerary, layout: {readonly beside: boolean}) {
	// The leg a delete asks about, from its own row, then waits on: it dims in place with a spinner until it goes.
	const asked = Option.filter(screen.dialog, Dialog.isAnyOf(['Delete']))
	return list<never>(system, {
		key: 'home',
		rows: Array.map(flights.sections, part => {
			const next = Option.filter(flights.next, found => Array.some(part.legs, leg => leg.id === found.id))
			return section<never>(
				system,
				part.key,
				Option.isSome(next) ? '' : part.title,
				Array.flatMap(part.legs, leg => {
					const ask = Option.filter(asked, dialog => dialog.id === leg.id)
					const pending = Option.exists(ask, Struct.get('pending'))
					const content = pipe(
						next,
						Option.filter(found => found.id === leg.id),
						Option.match({
							onNone: () => legRow(theme, leg, {pending}),
							onSome: found => nextCard(theme, found, {pending})
						})
					)
					return [
						...Option.toArray(Option.map(leg.transfer, transfer => transferLine(theme.scheme, leg.id, transfer))),
						swipeRow(system, {
							actions: legActions(screen, leg),
							choose: screen.legAction,
							confirmation: {
								action: 'Delete',
								asked: Option.exists(ask, dialog => !dialog.pending),
								confirm: (el, event) => screen.confirm(el, event, leg.id),
								dismiss: screen.dismiss,
								title: `Delete ${Option.match(ask, {onNone: () => leg.name, onSome: dialog => dialog.name})}?`
							},
							content,
							id: leg.id,
							pending,
							tint: iphonePalettes[theme.scheme].ink
						})
					]
				})
			)
		}),
		// Beside the open detail, the leg it shows is selected before any tap.
		selection: {
			id: shownItem<string>({beside: layout.beside, chosen: screen.selection.id, opensOn: screen.defaultId}),
			select: screen.chosen
		}
	})
}
