import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Match, Option, Schema, String, pipe} from 'effect'

import {Component, UiSchema} from 'effect/ui'

import type {Press} from '@deslop/components/model'
import {hosted, systemConfirmation, type ExpoUi} from '@deslop/components/native/expo-ui'
import {systemText} from '@deslop/components/native/recycled'
import {singleRow} from '@deslop/components/native/row-action'

import {sessionDescription, type SessionLabel} from './screen.ts'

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

function secondaryText(system: ExpoUi, text: string, color: string) {
	return system
		.Text<never>()
		.prop('text', text)
		.prop('modifiers', [
			{$type: 'font', textStyle: 'caption'},
			{$type: 'foregroundStyle', style: {color, type: 'color'}}
		])
}

export function sessionsHeading(system: ExpoUi, secondary: string) {
	return system
		.Host<never>()
		.prop('matchContentsVertical', true)
		.children(
			system
				.Stack<never>()
				.prop('alignment', 'firstTextBaseline')
				.children(
					systemText<never>(system, 'Browser sessions', 'title3'),
					system.Spacer<never>(),
					secondaryText(system, 'Last active', secondary)
				)
		)
}

export function sessionDevice(
	h: Native.H<never>,
	system: ExpoUi,
	row: SessionLabel & {id: string; color: string; current: boolean; danger: string; secondary: string},
	end: Press,
	compact?: () => Native.NoTextInput<never>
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
				Option.match(Option.fromUndefinedOr(compact), {
					onNone: () =>
						system
							.Stack<never>()
							.prop('spacing', 8)
							.prop('modifiers', [{$type: 'padding', bottom: 6, top: 6}])
							.children(
								system
									.Image<never>()
									.prop('systemName', icon)
									.prop('modifiers', [
										{$type: 'foregroundStyle', style: {color: row.color, type: 'color'}},
										{$type: 'frame', width: 20}
									]),
								system
									.Column<never>()
									.prop('alignment', 'leading')
									.prop('spacing', 2)
									.children(
										systemText<never>(system, row.device, 'headline'),
										secondaryText(system, row.address, row.secondary)
									),
								system.Spacer<never>(),
								(row.current || row.activity !== undefined) &&
									system
										.Column<never>()
										.prop('alignment', 'trailing')
										.prop('spacing', 2)
										.children(
											row.current && systemText<never>(system, 'This session', 'caption'),
											row.activity !== undefined && secondaryText(system, row.activity, row.secondary)
										)
							),
					onSome: draw => hosted(h, system, draw())
				}),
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
					confirmation: {
						action: 'End session',
						confirm: (el, event) => end(prompt.dismiss(el, event), event),
						message: Boolean.match(compact !== undefined, {
							onFalse: () =>
								pipe(
									[
										row.address,
										row.current && 'This session',
										row.activity !== undefined && `Last active: ${row.activity}`
									],
									Array.filter(String.isString),
									Array.join(' · ')
								),
							onTrue: () => sessionDescription(row, row.current)
						})
					},
					dismiss: prompt.dismiss,
					label: Boolean.match(row.device === 'Browser', {
						onFalse: () => `End ${row.device} session?`,
						onTrue: Function.constant('End browser session?')
					}),
					open: prompt.asking
				})
			)
		}
	})
}
