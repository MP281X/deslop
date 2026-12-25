import type {Native} from '@effect/ui-native'

import {Array, Option, Predicate} from 'effect'

import {Modifier} from './modifiers.ts'
import type {Leaf} from './pane.ts'
import type {SwiftUI} from './swift-ui.ts'

import type {Press, SFSymbol} from '#src/shared/model.ts'
import {PaneRead, paneProblem} from '#src/shared/panes.ts'
import {STATE_SYMBOLS} from '#src/shared/sections.ts'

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

// One independent part of a page on its read: the system's spinner while its first answer is on the way, why it failed with Retry, or what it holds. A part never draws a failure or a wait of its own.
export function partView<M>(
	ui: SwiftUI,
	part: {
		readonly content: () => Leaf<M>
		readonly read: PaneRead
		readonly retry: Press
		// What stands where its first read will land, in place of the system's spinner.
		readonly waiting?: (() => Leaf<M>) | undefined
	}
) {
	return Option.match(paneProblem(part.read), {
		onNone: () => {
			if (PaneRead.is('Ready')(part.read)) return part.content()
			if (Predicate.isNotUndefined(part.waiting)) return part.waiting()
			return ui
				.Progress<M>()
				.key('loading')
				.prop('modifiers', [Modifier.cases.accessibilityLabel.make({label: 'Loading'}), FILL])
		},
		onSome: problem =>
			unavailable<M>(ui, {
				cause: problem.cause,
				retry: problem.retry ? part.retry : undefined,
				symbol: STATE_SYMBOLS.failed,
				title: problem.title
			})
	})
}
