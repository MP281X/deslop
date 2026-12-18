import type {Native} from '@effect/ui-native'

import {Array, Option} from 'effect'

import {iconModifiers} from './commands.ts'
import {Modifier} from './modifiers.ts'
import {neutralTint} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'
import {toolbarControl} from './toolbar-control.ts'

import {SheetKind, checkedActions} from '#src/shared/model.ts'
import type {SheetOptions} from '#src/shared/model.ts'

// A sheet always closes by ✕ or a swipe down, even while its submit is in flight.
export function systemSheet<M, R = never>(
	ui: SwiftUI,
	sheet: SheetOptions<Native.NoTextInput<M, R>>,
	content: Native.NoTextInput<M, R>
) {
	if (!sheet.open) return undefined
	const sheetList = ui
		.List<M>()
		.prop('modifiers', [
			Modifier.cases.listStyle.make({style: 'insetGrouped'}),
			Modifier.cases.navigationBarTitleDisplayMode.make({displayMode: 'inline'}),
			Modifier.cases.navigationTitle.make({title: sheet.label}),
			Modifier.cases.keyboardDismiss.make({}),
			// Keep stable detents for streams and for forms whose keyboard insets change during a fold.
			...SheetKind.match(sheet.kind, {
				Content: fitted => [
					fitted.large
						? Modifier.cases.presentationDetents.make({detents: ['medium', 'large']})
						: Modifier.cases.fittedSheet.make({}),
					...Option.toArray(Option.map(fitted.anchor, anchor => Modifier.cases.defaultScrollAnchor.make({anchor})))
				],
				Form: () => [Modifier.cases.presentationDetents.make({detents: ['medium', 'large']})]
			})
		])
		.children(content)
	const dismissButton = sheet.dismiss(
		ui
			.Button<M>()
			.key('close')
			.prop('buttonRole', 'cancel')
			.prop('label', 'Close')
			.prop('systemImage', 'xmark')
			.prop('modifiers', [...iconModifiers('Close'), neutralTint]),
		'buttonPress'
	)
	return sheet.dismiss(ui.Sheet<M>().key('sheet').prop('isPresented', true), 'dismiss').children(
		ui.Navigation<M>().children(
			ui.Toolbar<M>().children(
				sheetList,
				ui
					.Slot<M>()
					.prop('name', 'content')
					.children(
						ui
							.Slot<M>()
							.key('close')
							.prop('name', 'item')
							.prop('extraProps', {placement: 'cancellationAction'})
							.children(dismissButton),
						...SheetKind.match(sheet.kind, {
							Content: () => [],
							Form: form =>
								Array.map(checkedActions(form.toolbar.actions), action =>
									ui
										.Slot<M>()
										.key(`action:${action.id}`)
										.prop('name', 'item')
										.prop('extraProps', {placement: 'confirmationAction'})
										.children(
											form.pending
												? ui.Progress<M>().key(`action:${action.id}`)
												: toolbarControl<M>(ui, action, form.toolbar.choose, {neutral: true})
										)
								)
						})
					)
			)
		)
	)
}
