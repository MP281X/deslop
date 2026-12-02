import type {Native} from '@effect/ui-native'

import {Function, Match, Schema, pipe} from 'effect'

import {Component, UiSchema} from 'effect/ui'

import type {Press} from '@deslop/components/model'
import {systemConfirmation, type ExpoUi} from '@deslop/components/native/expo-ui'
import {singleRow} from '@deslop/components/native/row-action'

const Action = UiSchema.TaggedEnum({Ask: {}, Dismiss: {}})
const Prompt = Component.define({message: Action, model: Schema.Boolean, name: 'SessionDevice', restore: false}).make({
	init: Function.constFalse,
	parts: (p, asking) => ({
		ask: p.part((el, event: string) => el.on(event, Action.Ask())),
		asking,
		dismiss: p.part((el, event: string) => el.on(event, Action.Dismiss()))
	}),
	update: {Ask: $ => $.set(true), Dismiss: $ => $.set(false)}
})

export function sessionDevice(
	h: Native.H<never>,
	system: ExpoUi,
	row: {id: string; address: string; device: string; color: string; danger: string},
	end: Press
) {
	const icon = pipe(
		Match.value(row.device),
		Match.when('iPhone', Function.constant('iphone')),
		Match.when('iPad', Function.constant('ipad')),
		Match.when('Android', Function.constant('smartphone')),
		Match.orElse(Function.constant('desktopcomputer'))
	)
	return Prompt(h, {
		key: row.id,
		view: prompt => {
			const swipe = system.Swipe<never>().children(
				system
					.Stack<never>()
					.children(
						system.Image<never>().prop('systemName', icon).prop('color', row.color),
						system.Text<never>().prop('text', row.address),
						system.Spacer<never>()
					),
				system
					.Slot<never>()
					.prop('name', 'actions')
					.prop('extraProps', {allowsFullSwipe: false, edge: 'trailing'})
					.children(
						prompt.ask(
							system
								.Button<never>()
								.prop('label', 'End session')
								.prop('modifiers', [{$type: 'tint', tint: {color: row.danger, type: 'color'}}]),
							'buttonPress'
						)
					)
			)
			return h.view.children(
				system
					.Host<never>()
					.prop('matchContentsVertical', true)
					.children(singleRow(h, system, swipe)),
				systemConfirmation<never, never>(system, {
					body: [],
					confirmation: {action: 'End session', confirm: (el, event) => end(prompt.dismiss(el, event), event)},
					dismiss: prompt.dismiss,
					label: `End session at ${row.address}?`,
					open: prompt.asking
				})
			)
		}
	})
}
