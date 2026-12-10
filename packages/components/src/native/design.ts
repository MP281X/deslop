// oxlint-disable-next-line import/no-unassigned-import -- Effect UI native skips React Native's renderer, so iPhone code starts its timers itself.
import 'react-native/Libraries/Core/setUpTimers'

import type {Native} from '@effect/ui-native'

import {Array, Option, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}

import {systemConfirmation} from './confirmation.ts'
import {GLASS, defaultSystem, hosted, isSwiftUI} from './expo-ui.ts'
import type {ExpoUi} from './expo-ui.ts'
import {placedToolbar, systemSheet} from './navigation.ts'
import {UpdateModel} from './update.ts'

import {paneChildren} from '#src/shared/model.ts'
import type {LayoutOptions, SheetOptions} from '#src/shared/model.ts'
import type {Scheme} from '#src/shared/styles.ts'

// What an open sheet or confirmation presents over a screen that has no list beside it.
export function overlay<M, R>(
	h: Native.H<M>,
	ui: ExpoUi,
	options: {readonly sheet?: SheetOptions<Native.NoTextInput<M, R>> | undefined}
) {
	const sheet = Option.fromUndefinedOr(options.sheet)
	return h.view.style({height: 1, left: 0, position: 'absolute', top: 0, width: 1}).children(
		systemConfirmation(ui, sheet),
		pipe(
			sheet,
			Option.filter(open => open.open && open.confirmation === undefined),
			Option.map(open =>
				ui
					.Host<M>()
					.style({height: 1, width: 1})
					.children(
						systemSheet(
							ui,
							open,
							Array.map(
								[...paneChildren(Option.some(open.body)), ...paneChildren(Option.fromUndefinedOr(open.actions))],
								child => hosted(h, ui, child)
							)
						)
					)
			),
			Option.getOrUndefined
		)
	)
}

export function updateBar<M>(h: Native.H<M>, ui: ExpoUi) {
	return UpdateModel(h, {
		key: 'update',
		view: update =>
			h.view
				.style({bottom: 12, left: 0, position: 'absolute', right: 0})
				.prop('pointerEvents', 'box-none')
				.children(
					update.ready &&
						ui
							.Host<M>()
							.style({alignSelf: 'center'})
							.prop('matchContentsHorizontal', true)
							.prop('matchContentsVertical', true)
							.children(
								ui
									.Stack<M>()
									.prop('spacing', 16)
									.prop('modifiers', [{$type: 'padding', bottom: 5, leading: 16, top: 5, trailing: 5}, GLASS])
									.children(
										ui.Text<M>().prop('text', 'New version ready'),
										update.restart(
											ui
												.Button<M>()
												.prop('label', 'Restart')
												.prop('modifiers', [
													{$type: 'buttonStyle', style: 'borderedProminent'},
													{$type: 'buttonBorderShape', shape: 'capsule'},
													{$type: 'controlSize', size: 'small'}
												]),
											'buttonPress'
										)
									)
							)
				)
	})
}

export function Layout<M, R>(
	h: Native.H<M>,
	options: LayoutOptions<Native.NoTextInput<M, R>> & {content: Native.NoTextInput<M, R>; portfolio?: boolean},
	scheme: Scheme
) {
	const ui = defaultSystem(expoUiPackage)
	return h.view.style({flex: 1}).children(
		ui
			.Host<M>()
			.style({flex: 1})
			.prop('colorScheme', options.portfolio === true ? 'dark' : scheme)
			.children(
				ui.Navigation<M>().children(
					placedToolbar(
						ui,
						// A SwiftUI message, such as a sign-in or a failure, fills the screen and centres itself.
						isSwiftUI(options.content)
							? hosted(h, ui, options.content)
							: ui.RNHost<M>().children(h.view.style({flex: 1}).prop('collapsable', false).children(options.content)),
						{toolbar: Option.fromUndefinedOr(options.toolbar)}
					)
				)
			),
		overlay(h, ui, {sheet: options.sheet}),
		updateBar(h, ui)
	)
}
