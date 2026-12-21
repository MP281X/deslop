import type {Native} from '@effect/ui-native'

import {Array, Option} from 'effect'

import {Modifier, listSurface} from './modifiers.ts'
import {row, section} from './pane.ts'
import {NO_SEPARATOR} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'
import type {Theme} from './theme.ts'

import type {Press, SFSymbol} from '#src/shared/model.ts'

// The rows a first read will fill, drawn as the system's placeholder: grey shapes of a name, its line and a value, so nothing moves when the read lands. Widths vary so the column reads as a list, not a grid.
const PLACEHOLDER_NAMES = [
	'Placeholder service',
	'Placeholder',
	'Placeholder name here',
	'Placeholder row',
	'Placeholder item'
]
const PLACEHOLDER_LINES = ['placeholder · line', 'placeholder line here', 'placeholder', 'placeholder · placeholder']

const FILL = Modifier.cases.frame.make({maxHeight: Option.some(Infinity), maxWidth: Option.some(Infinity)})

// The system's empty or failed state filling its pane, with any buttons under it.
export function unavailableView<M>(
	ui: SwiftUI,
	options: {
		readonly cause?: string | undefined
		// Placed after the state's own fill, such as a list row's clear background.
		readonly modifiers?: readonly Modifier[] | undefined
		readonly symbol?: SFSymbol | undefined
		readonly title: string
	},
	actions: readonly Native.NoTextInput<M>[]
) {
	return ui
		.Unavailable<M>()
		.prop('title', options.title)
		.prop('description', options.cause)
		.prop('systemImage', options.symbol)
		.prop('modifiers', [FILL, ...(options.modifiers ?? [])])
		.children(
			Array.isReadonlyArrayNonEmpty(actions) &&
				ui
					.Slot<M>()
					.prop('name', 'actions')
					.children(...actions)
		)
}

// Every pane's one empty or failed state, Apple's ContentUnavailableView: a short title in sentence case, as the web words it, such as “No trips yet”, “Couldn’t load notes”, “Not found” or “No results for “q””, the one-line cause under it, and Retry when asking again can help. `questionmark.folder` is for Not found alone.
export function unavailable<M>(
	ui: SwiftUI,
	options: {
		readonly cause?: string | undefined
		readonly modifiers?: readonly Modifier[] | undefined
		readonly retry?: Press | undefined
		readonly symbol?: SFSymbol | undefined
		readonly title: string
	}
) {
	return unavailableView<M>(
		ui,
		options,
		Option.toArray(
			Option.map(Option.fromUndefinedOr(options.retry), retry =>
				retry(
					ui
						.Button<M>()
						.prop('label', 'Retry')
						.prop('systemImage', 'arrow.clockwise')
						.prop('modifiers', [Modifier.cases.buttonStyle.make({style: 'glass'})]),
					'buttonPress'
				)
			)
		)
	)
}

// Keep search attached to its list while waiting, after an empty answer and through Retry. The message stands alone, centred across the row with no separator above or below it, as a pane's own state does.
export function listMessage<M>(ui: SwiftUI, options: Parameters<typeof unavailable<M>>[1]) {
	return unavailable<M>(ui, {
		...options,
		modifiers: [Modifier.cases.listRowBackground.make({color: '#00000000'}), NO_SEPARATOR]
	}).key('none')
}

export function searching<M>(ui: SwiftUI, theme: Theme, title: string) {
	return section<M>(
		ui,
		'searching',
		'',
		row<M>(ui, theme, {action: ui.Progress<M>().key('searching'), id: 'searching', name: title})
	)
}

// The shape of the rows a first read will fill, so the placeholder list is the list that lands: its style, its row count and whether rows end on a figure.
export type PlaceholderOptions = {
	// A figure at each row's end, such as a size or a time.
	readonly figure?: boolean | undefined
	// Apple's inset groups on the black canvas, as a grouped list draws them; otherwise plain rows edge to edge.
	readonly grouped?: boolean | undefined
	readonly rows?: number | undefined
}

// A plain list of rows that end on a figure: the default for a column's first read.
export const PLAIN_PLACEHOLDER: PlaceholderOptions = {figure: true}

function placeholderRow<M>(ui: SwiftUI, index: number, options: PlaceholderOptions = PLAIN_PLACEHOLDER) {
	return ui
		.Stack<M>()
		.key(`placeholder:${index}`)
		.prop('spacing', 12)
		.prop('modifiers', [Modifier.cases.accessibilityHidden.make({hidden: true})])
		.children(
			ui
				.Column<M>()
				.prop('alignment', 'leading')
				.prop('spacing', 2)
				.children(
					ui.Text<M>().prop('text', PLACEHOLDER_NAMES[index % PLACEHOLDER_NAMES.length] ?? ''),
					ui
						.Text<M>()
						.prop('text', PLACEHOLDER_LINES[index % PLACEHOLDER_LINES.length] ?? '')
						.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('footnote')})])
				),
			ui.Spacer<M>(),
			options.figure !== false &&
				ui
					.Text<M>()
					.prop('text', '000 MB')
					.prop('modifiers', [
						Modifier.cases.font.make({design: Option.some('monospaced'), textStyle: Option.some('subheadline')})
					])
		)
}

const PLACEHOLDER = [
	Modifier.cases.redacted.make({reasons: ['placeholder']}),
	Modifier.cases.disabled.make({disabled: true}),
	Modifier.cases.accessibilityLabel.make({label: 'Loading'})
]

// Keep search attached to the same list through the first read: the section holds placeholder rows.
export function loadingSection<M>(ui: SwiftUI, key: string, count = 6) {
	return ui
		.Section<M>()
		.key(key)
		.prop('modifiers', PLACEHOLDER)
		.children(
			ui
				.Slot<M>()
				.prop('name', 'content')
				.children(Array.makeBy(count, index => placeholderRow<M>(ui, index)))
		)
}

// One placeholder row among rows already read, such as the next page's place at a list's foot or a span's details on their way; `modifiers` can make it read that page once it comes on screen.
export function placeholder<M>(ui: SwiftUI, key: string, modifiers: readonly Modifier[] = []) {
	return ui
		.Group<M>()
		.key(key)
		.prop('modifiers', [...PLACEHOLDER, ...modifiers])
		.children(placeholderRow<M>(ui, 0))
}

// A pane's first read: the list it will become, plain or in inset groups, its rows as placeholders, so the rows land where the shapes stood.
export function loadingView<M>(ui: SwiftUI, options: PlaceholderOptions) {
	const rows = Array.makeBy(options.rows ?? 10, index => placeholderRow<M>(ui, index, options))
	return ui
		.List<M>()
		.key('loading')
		.prop('modifiers', [...listSurface({grouped: options.grouped, meterRows: false, selected: []}), ...PLACEHOLDER])
		.children(
			options.grouped === true
				? ui.Section<M>().key('placeholders').children(ui.Slot<M>().prop('name', 'content').children(rows))
				: rows
		)
}
