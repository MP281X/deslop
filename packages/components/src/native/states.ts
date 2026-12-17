import type {Native} from '@effect/ui-native'

import {Array, Option} from 'effect'

import {Modifier} from './modifiers.ts'
import {row, section} from './pane.ts'
import type {SwiftUI} from './swift-ui.ts'
import type {Theme} from './theme.ts'

import type {Press, SFSymbol} from '#src/shared/model.ts'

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

// Every pane's one empty or failed state, Apple's ContentUnavailableView: a short title in sentence case, as the web words it, such as “No trips yet”, “Couldn’t load notes”, “Not found” or “No results for “q””, the one-line cause under it, and Retry when asking again can help. `questionmark.folder` is for Not found alone.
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

export function searching<M>(ui: SwiftUI, theme: Theme, title: string) {
	return section<M>(
		ui,
		'searching',
		'',
		row<M>(ui, theme, {action: ui.Progress<M>().key('searching'), id: 'searching', name: title})
	)
}

const PROGRESS = [Modifier.cases.accessibilityLabel.make({label: 'Loading'}), Modifier.cases.delayedProgress.make({})]

// Keep search attached to the same list through the first read.
export function loadingSection<M>(ui: SwiftUI, key: string) {
	return section<M>(
		ui,
		key,
		'',
		ui
			.Progress<M>()
			.prop('modifiers', [
				Modifier.cases.frame.make({maxWidth: Option.some(Infinity)}),
				Modifier.cases.listRowBackground.make({color: '#00000000'}),
				...PROGRESS
			])
	)
}

export function loadingView<M>(ui: SwiftUI) {
	return ui
		.Progress<M>()
		.key('loading')
		.prop('modifiers', [FILL, ...PROGRESS])
}
