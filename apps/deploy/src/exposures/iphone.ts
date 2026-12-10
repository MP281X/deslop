import {Array, Option, Predicate, String, pipe} from 'effect'

import type {SheetOptions} from '@deslop/components/model'
import {nativeComponents} from '@deslop/components/native/components'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {Modifier} from '@deslop/components/native/modifiers'
import {systemText} from '@deslop/components/native/recycled'
import {system} from '@deslop/components/native/swift-ui'
import {hues} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {DeployScreen} from '#app'

import {actionSheet} from '#inventory/iphone.ts'
import type {PhoneLeaf, SheetCommon} from '#inventory/iphone.ts'

function section(key: string, content: PhoneLeaf, footer: Option.Option<string>) {
	return system
		.Section<never>()
		.key(key)
		.children(
			system.Slot<never>().prop('name', 'content').children(content),
			Option.getOrUndefined(
				Option.map(footer, text =>
					system
						.Slot<never>()
						.prop('name', 'footer')
						.children(systemText<never>(system, text, 'caption'))
				)
			)
		)
}

// The sheet that publishes a port, as a native form: who can reach it, the address it gets, and Expose. It takes the height its two rows need.
function exposeSheet(
	screen: DeployScreen,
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
					Modifier.cases.pickerStyle.make({style: 'segmented'}),
					Modifier.cases.disabled.make({disabled: dialog.pending})
				]),
			'selectionChange',
			event => {
				if (Predicate.hasProperty(event, 'selection') && Predicate.isString(event.selection)) {
					return Option.some(event.selection)
				}
				return Option.none()
			}
		)
		.children(
			system
				.Slot<never>()
				.prop('name', 'content')
				.children(
					Array.map(dialog.kinds, kind =>
						systemText<never>(system, String.capitalize(kind), 'body').prop('modifiers', [
							Modifier.cases.tag.make({tag: kind})
						])
					)
				)
		)
	return {
		...common,
		// One SwiftUI group, which the sheet hosts as a form.
		body: system.Group<never>().children(
			section('reach', kinds, Option.some(dialog.text)),
			section(
				'expose',
				screen.submit(
					system
						.Button<never>()
						.prop('label', dialog.pending ? 'Exposing…' : 'Expose')
						.prop('modifiers', [
							Modifier.cases.buttonStyle.make({style: 'bordered'}),
							Modifier.cases.disabled.make({disabled: dialog.disabled})
						]),
					'buttonPress'
				),
				Option.none()
			)
		)
	} satisfies SheetOptions<PhoneLeaf>
}

// The sheet an open dialog asks for: a port to expose, a service's logs, or why an action failed.
export function dialogSheet(h: PhoneHost, screen: DeployScreen, scheme: Scheme) {
	return pipe(
		Option.fromUndefinedOr(screen.dialog),
		Option.filter(dialog => dialog.open),
		Option.map(dialog => {
			const common = {
				dismiss: screen.dismiss,
				label: dialog.label,
				open: true,
				pending: dialog.pending
			} satisfies SheetCommon
			if (Predicate.isTagged(dialog, 'Expose')) return exposeSheet(screen, dialog, common)
			return actionSheet(h, nativeComponents<never>({hue: hues.deploy, scheme}), dialog, common)
		}),
		Option.getOrUndefined
	)
}
