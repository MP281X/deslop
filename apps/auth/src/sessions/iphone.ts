import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, Schema, String, pipe} from 'effect'

import {Component, UiSchema} from 'effect/ui'

import type {Press} from '@deslop/components/model'
import {systemConfirmation} from '@deslop/components/native/expo-ui'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {systemText} from '@deslop/components/native/recycled'
import {singleRow} from '@deslop/components/native/row-action'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import {sessionDescription} from './screen.ts'
import type {SessionLabel} from './screen.ts'
import {browserMarks} from './shared.ts'

const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}
const ONE_LINE = {$type: 'lineLimit', limit: 1, reservesSpace: false}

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

function secondaryText(system: ExpoUi, text: string, size: number) {
	return system
		.Text<never>()
		.prop('text', text)
		.prop('modifiers', [{$type: 'font', size}, SECONDARY, ONE_LINE])
}

// A session's logo on the neutral tile: the browser's own where it has one, else the kind of device it runs on.
export function SessionTile(
	system: ExpoUi,
	scheme: Scheme,
	session: {readonly browser: string; readonly device: string},
	tint = palettes[scheme].secondary
) {
	return LogoTile<never>(system, {
		scheme,
		tint,
		...pipe(
			session.browser,
			Option.liftPredicate(name => name === 'Chrome' || name === 'Safari'),
			Option.match({
				onNone: () => ({
					symbol: Boolean.match(
						session.device === 'iPhone' || session.device === 'iPad' || session.device === 'Android',
						{onFalse: Function.constant('desktopcomputer'), onTrue: Function.constant('iphone')}
					)
				}),
				onSome: name => ({source: browserMarks[name]})
			})
		)
	})
}

export function SessionsHeading(system: ExpoUi) {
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
					secondaryText(system, 'Last active', 12)
				)
		)
}

// One session: swipe to end it, after the system asks.
export function SessionRow(
	h: Native.H<never>,
	system: ExpoUi,
	options: {
		readonly current: boolean
		readonly end: Press
		readonly id: string
		readonly scheme: Scheme
		readonly session: SessionLabel
	}
) {
	const session = options.session
	const palette = palettes[options.scheme]
	return Prompt(h, {
		key: options.id,
		view: prompt => {
			const swipe = system.Swipe<never>().children(
				system
					.Stack<never>()
					.prop('spacing', 10)
					.prop('modifiers', [{$type: 'padding', bottom: 6, top: 6}])
					.children(
						SessionTile(
							system,
							options.scheme,
							session,
							Boolean.match(options.current, {
								onFalse: Function.constant(palette.secondary),
								onTrue: Function.constant(palette.accent.auth)
							})
						),
						system
							.Column<never>()
							.prop('alignment', 'leading')
							.prop('spacing', 2)
							.children(
								systemText<never>(system, session.address, 'headline'),
								secondaryText(
									system,
									pipe(
										[session.browser, session.device !== 'Browser' && session.device],
										Array.filter(String.isString),
										Array.join(' · ')
									),
									12
								)
							),
						system.Spacer<never>(),
						(options.current || session.activity !== undefined) &&
							system
								.Column<never>()
								.prop('alignment', 'trailing')
								.prop('spacing', 2)
								.children(
									options.current && systemText<never>(system, 'This session', 'caption'),
									session.activity !== undefined && secondaryText(system, session.activity, 12)
								)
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
								.prop('modifiers', [{$type: 'tint', tint: {color: palette.error, type: 'color'}}]),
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
						confirm: (el, event) => options.end(prompt.dismiss(el, event), event),
						message: sessionDescription(session, options.current)
					},
					dismiss: prompt.dismiss,
					label: Boolean.match(session.device === 'Browser', {
						onFalse: () => `End ${session.device} session?`,
						onTrue: Function.constant('End browser session?')
					}),
					open: prompt.asking
				})
			)
		}
	})
}
