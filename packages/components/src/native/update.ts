import {Effect, Option, Schema, Stream} from 'effect'

import {Atom, AtomRegistry} from 'effect/reactivity'
import {Component, Subscription, UiSchema} from 'effect/ui'

import {GLASS} from './expo-ui.ts'
import type {ExpoUi} from './expo-ui.ts'

import type {Press} from '#src/shared/model.ts'

// The device's one registry for the newer version: the iPhone shell sets the restart into the version it has downloaded, or none while there is no newer version, and the bar on every screen draws it.
export const restartRegistry = AtomRegistry.make()
export const restartAtom = Atom.keepAlive(Atom.make(Option.none<Effect.Effect<void>>()))

const restartStream = AtomRegistry.toStream(restartRegistry, restartAtom)

const restart = Effect.suspend(() => Option.getOrElse(restartRegistry.get(restartAtom), () => Effect.void))

const UpdateMessage = UiSchema.TaggedEnum({Changed: {ready: Schema.Boolean}, Restarted: {}, Settled: {}})

// One subscription for the workspace, shared by its bar and by both panes' scroll clearance.
export const UpdateModel = Component.define({
	message: UpdateMessage,
	model: Schema.Struct({ready: Schema.Boolean, restarting: Schema.Boolean}),
	name: 'DesignUpdate'
}).make({
	init: () => ({ready: Option.isSome(restartRegistry.get(restartAtom)), restarting: false}),
	parts: (p, model) => ({
		ready: model.ready,
		restart: p.part((el, event: string) => el.on(event, UpdateMessage.Restarted()))
	}),
	subscriptions: $ => [
		Subscription.make(
			'DesignUpdate',
			Stream.map(restartStream, next => UpdateMessage.Changed({ready: Option.isSome(next)}))
		),
		// A restart that returns failed, so the next press tries again.
		$.model.restarting &&
			Subscription.make(
				'DesignRestart',
				Stream.map(Stream.fromEffect(restart), () => UpdateMessage.Settled())
			)
	],
	update: {
		Changed: ($, message) => $.evolve({ready: message.ready}),
		Restarted: $ => $.evolve({restarting: true}),
		Settled: $ => $.evolve({restarting: false})
	}
})

// The bar every screen shows once a newer version is ready, with its Restart.
export function glassUpdate<M>(ui: ExpoUi, press: Press) {
	return ui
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
					press(
						ui
							.Button<M>()
							.prop('label', 'Restart')
							.prop('modifiers', [{$type: 'buttonStyle', style: 'bordered'}]),
						'buttonPress'
					)
				)
		)
}
