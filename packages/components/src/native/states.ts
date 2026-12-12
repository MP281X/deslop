import type {Native} from '@effect/ui-native'

import {Array, Option} from 'effect'

import {LIST_SURFACE, Modifier} from './modifiers.ts'
import {row, section} from './pane.ts'
import type {SwiftUI} from './swift-ui.ts'

import type {Press, SFSymbol} from '#src/shared/model.ts'

// Names of the lengths rows have, which the placeholder draws as grey bars.
const PLACEHOLDERS = [
	{name: 'Placeholder name here', subtitle: 'Placeholder', value: '00:00'},
	{name: 'Placeholder name', subtitle: 'Placeholder line', value: '000'},
	{name: 'A longer placeholder name', subtitle: 'Placeholder', value: '00:00'}
] as const

const FILL = Modifier.cases.frame.make({maxHeight: Option.some(Infinity), maxWidth: Option.some(Infinity)})

// The system's empty or failed state filling its pane, with any buttons under it.
export function unavailableView<M>(
	ui: SwiftUI,
	options: {readonly cause?: string | undefined; readonly symbol?: SFSymbol | undefined; readonly title: string},
	actions: readonly Native.NoTextInput<M>[]
) {
	return ui
		.Unavailable<M>()
		.prop('title', options.title)
		.prop('description', options.cause)
		.prop('systemImage', options.symbol)
		.prop('modifiers', [FILL])
		.children(
			Array.isReadonlyArrayNonEmpty(actions) &&
				ui
					.Slot<M>()
					.prop('name', 'actions')
					.children(...actions)
		)
}

// Every pane's one empty or failed state, Apple's ContentUnavailableView: a short title in title case, such as “No Trips”, “Couldn’t Load Notes”, “Not Found” or “No Results for “q””, the one-line cause under it, and Retry when asking again can help. `questionmark.folder` is for Not Found alone.
export function unavailable<M>(
	ui: SwiftUI,
	options: {
		readonly cause?: string | undefined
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
						.prop('modifiers', [Modifier.cases.buttonStyle.make({style: 'glass'})]),
					'buttonPress'
				)
			)
		)
	)
}

// Keep search attached to its list while waiting, after an empty answer and through Retry.
export function listMessage<M>(ui: SwiftUI, options: Parameters<typeof unavailable<M>>[1]) {
	return unavailable<M>(ui, options)
		.key('none')
		.prop('modifiers', [Modifier.cases.listRowBackground.make({color: '#00000000'})])
}

export function searching<M>(ui: SwiftUI, title: string) {
	return section<M>(
		ui,
		'searching',
		'',
		row<M>(ui, {action: ui.Progress<M>().key('searching'), id: 'searching', name: title})
	)
}

// A pane whose first read is still loading keeps its layout: the system's redacted rows stand where its rows will be, under section headers, never a spinner on a blank page.
export function placeholderList<M>(ui: SwiftUI, key: string) {
	return ui
		.List<M>()
		.key(key)
		.prop('modifiers', [
			...LIST_SURFACE,
			Modifier.cases.redacted.make({reasons: ['placeholder']}),
			Modifier.cases.disabled.make({disabled: true}),
			Modifier.cases.accessibilityLabel.make({label: 'Loading'})
		])
		.children(
			Array.map([3, 2], (count, group) =>
				section<M>(
					ui,
					`placeholder:${group}`,
					'Placeholder',
					Array.makeBy(count, index => {
						const text = PLACEHOLDERS[(group + index) % PLACEHOLDERS.length] ?? PLACEHOLDERS[0]
						return row<M>(ui, {
							...text,
							id: `placeholder:${group}:${index}`,
							// The tile a row's mark stands on.
							mark: ui
								.Stack<M>()
								.prop('modifiers', [
									Modifier.cases.frame.make({height: Option.some(30), width: Option.some(30)}),
									Modifier.cases.background.make({
										cornerRadius: Option.some(7),
										shape: Option.some('roundedRectangle'),
										style: {hierarchical: 'tertiary'}
									})
								])
						})
					})
				)
			)
		)
}
