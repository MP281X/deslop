import {Array, Boolean, Function, Predicate, String} from 'effect'

import type {SheetOptions} from '@deslop/components/model'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {systemText} from '@deslop/components/native/recycled'

import type {DeployScreen} from '#app'

import type {PhoneLeaf, SheetCommon} from '#metrics/iphone.ts'

function section(system: ExpoUi, key: string, content: PhoneLeaf, footer?: string) {
	return system
		.Section<never>()
		.key(key)
		.children(
			system.Slot<never>().prop('name', 'content').children(content),
			footer !== undefined &&
				system
					.Slot<never>()
					.prop('name', 'footer')
					.children(systemText<never>(system, footer, 'caption'))
		)
}

// The sheet that publishes a port, as a native form: who can reach it, the address it gets, and Expose.
export function exposeSheetOptions(
	screen: DeployScreen,
	system: ExpoUi,
	dialog: Extract<NonNullable<DeployScreen['dialog']>, {readonly _tag: 'Expose'}>,
	common: SheetCommon
) {
	const kinds = screen
		.choose(
			system
				.Picker<never>()
				.prop('label', 'Who can reach it')
				.prop('selection', dialog.kind)
				.prop('modifiers', [
					{$type: 'pickerStyle', style: 'segmented'},
					{$type: 'disabled', disabled: screen.pending}
				]),
			'selectionChange',
			event => {
				if (Predicate.hasProperty(event, 'selection') && Predicate.isString(event.selection)) return event.selection
				return undefined
			}
		)
		.children(
			system
				.Slot<never>()
				.prop('name', 'content')
				.children(
					Array.map(dialog.kinds, kind =>
						systemText<never>(system, String.capitalize(kind), 'body').prop('modifiers', [{$type: 'tag', tag: kind}])
					)
				)
		)
	return {
		...common,
		actions: [],
		// One SwiftUI group, which the sheet hosts as a form.
		body: system.Group<never>().children(
			section(system, 'reach', kinds, dialog.text),
			section(
				system,
				'expose',
				screen.submit(
					system
						.Button<never>()
						.prop(
							'label',
							Boolean.match(screen.pending, {
								onFalse: Function.constant('Expose'),
								onTrue: Function.constant('Exposing…')
							})
						)
						.prop('modifiers', [
							{$type: 'buttonStyle', style: 'borderedProminent'},
							{$type: 'disabled', disabled: dialog.disabled}
						]),
					'buttonPress'
				)
			)
		),
		height: 0.58
	} satisfies SheetOptions<PhoneLeaf>
}
