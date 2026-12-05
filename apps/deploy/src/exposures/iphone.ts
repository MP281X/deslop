import {Array, Boolean, Function, Predicate, String} from 'effect'

import type {SheetOptions} from '@deslop/components/model'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {systemText} from '@deslop/components/native/recycled'
import {formField} from '@deslop/components/native/writing-field'

import type {DeployScreen} from '#app'

import {ReachInput} from './contract.ts'

import type {PhoneHost, PhoneLeaf, SheetCommon} from '#metrics/iphone.ts'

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

// The sheet that publishes a port, as a native form: who can reach it, the hostname for a public one, and Expose.
export function exposeSheetOptions(
	host: PhoneHost,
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
					Array.map(ReachInput.fields.kind.literals, kind =>
						systemText<never>(system, String.capitalize(kind), 'body').prop('modifiers', [{$type: 'tag', tag: kind}])
					)
				)
		)
	return {
		...common,
		actions: [],
		// One SwiftUI group: the field is a component, which the sheet would host as a plain view if it stood alone.
		body: system.Group<never>().children(
			section(
				system,
				'reach',
				kinds,
				Boolean.match(dialog.kind === 'tailnet', {onFalse: Function.constUndefined, onTrue: () => dialog.text})
			),
			...Boolean.match(dialog.kind === 'tailnet', {
				onFalse: () => [
					formField<never>(host, system, {
						disabled: screen.pending,
						input: screen.hostname,
						key: 'hostname',
						keyboard: 'url',
						label: 'Hostname',
						placeholder: 'app.example.com',
						title: 'Hostname',
						value: dialog.hostname
					})
				],
				onTrue: Array.empty<PhoneLeaf>
			}),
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
