import type {Native} from '@effect/ui-native'

import {Array, Option} from 'effect'

import {LIST_SURFACE, Modifier} from './modifiers.ts'
import {row, section} from './pane.ts'
import type {SwiftUI} from './swift-ui.ts'

import type {Press, SFSymbol} from '#src/shared/model.ts'

// Name lengths the redacted rows draw as grey bars; nothing else of a row is invented.
const PLACEHOLDERS = ['Placeholder name here', 'Placeholder name', 'A longer placeholder name'] as const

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

// Rows standing where a read's rows will land, as the system's redacted placeholders: no header, mark or value of their own. VoiceOver hears one Loading.
export function placeholderRows<M>(ui: SwiftUI, key: string, count: number) {
	return section<M>(
		ui,
		key,
		'',
		Array.makeBy(count, index =>
			row<M>(ui, {id: `${key}:${index}`, name: PLACEHOLDERS[index % PLACEHOLDERS.length] ?? PLACEHOLDERS[0]}).prop(
				'modifiers',
				[
					Modifier.cases.alignmentGuide.make({guide: 'listRowSeparatorLeading', value: 0}),
					Modifier.cases.redacted.make({reasons: ['placeholder']}),
					Modifier.cases.disabled.make({disabled: true}),
					index === 0
						? Modifier.cases.accessibilityLabel.make({label: 'Loading'})
						: Modifier.cases.accessibilityHidden.make({hidden: true})
				]
			)
		)
	)
}

// A pane with nothing of its own to show until its first read lands: its list, holding placeholder rows, under the navigation bar it keeps.
export function placeholderList<M>(ui: SwiftUI, key: string) {
	return ui
		.List<M>()
		.key(key)
		.prop('modifiers', LIST_SURFACE)
		.children(placeholderRows<M>(ui, 'placeholder', 8))
}

// With no saved rows, keep the navigation bar in place while the first read settles.
export function loadingView<M>(ui: SwiftUI) {
	return ui
		.Progress<M>()
		.key('loading')
		.prop('modifiers', [FILL, Modifier.cases.accessibilityLabel.make({label: 'Loading'})])
}
