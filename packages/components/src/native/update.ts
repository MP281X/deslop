import {Component, Subscription, UiSchema} from '@effect/ui'

import {Effect, Option, Schema, Stream} from 'effect'

import {Atom, AtomRegistry} from 'effect/reactivity'

// The device's one registry for the newer version: the iPhone shell reports it, and the bar on every screen draws it.
const registry = AtomRegistry.make()
const restartAtom = Atom.keepAlive(Atom.make(Option.none<Effect.Effect<void>>()))

// Sets the restart into the newer version the iPhone has downloaded, or none while there is no newer version.
export function setRestart(restart: Option.Option<Effect.Effect<void>>) {
	registry.set(restartAtom, restart)
}

const restartStream = AtomRegistry.toStream(registry, restartAtom)

const restart = Effect.suspend(() => Option.getOrElse(registry.get(restartAtom), () => Effect.void))

const UpdateMessage = UiSchema.TaggedEnum({Changed: {ready: Schema.Boolean}, Restarted: {}, Settled: {}})

// One subscription for the workspace, shared by its bar and by both panes' scroll clearance.
export const UpdateModel = Component.define({
	message: UpdateMessage,
	model: Schema.Struct({ready: Schema.Boolean, restarting: Schema.Boolean}),
	name: 'DesignUpdate'
}).make({
	init: () => ({ready: Option.isSome(registry.get(restartAtom)), restarting: false}),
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

export type UpdateParts = Component.Headless.Parts<typeof UpdateModel>
