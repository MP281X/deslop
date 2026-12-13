// oxlint-disable-next-line import/no-unassigned-import -- Effect UI native skips React Native's renderer, so iPhone code starts its timers itself.
import 'react-native/Libraries/Core/setUpTimers'

import type {Native} from '@effect/ui-native'

import {Array, Option, Predicate} from 'effect'

import {systemFailure} from './confirmation.ts'
import {systemSheet} from './navigation.ts'
import {hosted, isSwiftUI, system} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'

import {paneChildren} from '#src/shared/model.ts'
import type {FailureAlertOptions, SheetOptions} from '#src/shared/model.ts'
import type {Scheme} from '#src/shared/styles.ts'

// What an open sheet or failure presents over a screen.
export function overlay<M, R = never>(
	h: Native.H<M>,
	ui: SwiftUI,
	options: {readonly sheet?: FailureAlertOptions | SheetOptions<Native.NoTextInput<M, R>> | undefined}
) {
	if (Predicate.isUndefined(options.sheet)) return undefined
	if (!Predicate.hasProperty(options.sheet, 'kind')) {
		return systemFailure<M>(ui, options.sheet.label, options.sheet.dismiss, options.sheet.failure)
	}
	return systemSheet<M, R>(
		ui,
		options.sheet,
		Array.map(paneChildren(Option.some(options.sheet.body)), child => hosted(h, ui, child))
	)
}

export function Layout<M, R>(h: Native.H<M>, options: {content: Native.NoTextInput<M, R>}, scheme: Scheme) {
	const ui = system
	return h.view.style({flex: 1}).children(
		ui
			.Host<M>()
			.style({flex: 1})
			.prop('colorScheme', scheme)
			.children(
				ui.Navigation<M>().children(
					// A SwiftUI message, such as a sign-in or a failure, fills the screen and centres itself.
					isSwiftUI(options.content)
						? hosted(h, ui, options.content)
						: ui.RNHost<M>().children(h.view.style({flex: 1}).prop('collapsable', false).children(options.content))
				)
			)
	)
}
