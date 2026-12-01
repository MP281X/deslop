import {Component, Mount, Subscription, UiSchema} from '@effect/ui'
import type {NativeHost} from '@effect/ui-native'

import {Effect, Predicate, Schema, Stream, pipe} from 'effect'

export const RestoreDetailScroll = Mount.make(
	'RestoreDetailScroll',
	{args: {frame: Schema.String, y: Schema.UndefinedOr(Schema.Finite)}},
	(node: NativeHost.NativeNode, _initial, changes) =>
		pipe(
			changes,
			// UIKit adjusts the inset even when a rotation leaves the same scroll view mounted.
			Stream.changesWith((previous, next) => previous.frame === next.frame),
			Stream.runForEach(offset =>
				Effect.sync(() => {
					if (offset.y !== undefined) node.host.command(node, 'scrollTo', [0, offset.y, false])
				})
			),
			Effect.as(Component.noop)
		)
)

type ScrollEnd = typeof ScrollEnd.Type
const ScrollEnd = Schema.Literals(['scrollEndDrag', 'momentumScrollEnd'])
type ScrollLayout = typeof ScrollLayout.Type
const ScrollLayout = Schema.Struct({layout: Schema.Struct({height: Schema.Finite, width: Schema.Finite})})
const ScrollMessage = UiSchema.TaggedEnum({
	Measured: {frame: Schema.String},
	MomentumBegan: {id: Schema.String},
	Scrolled: {event: ScrollEnd, id: Schema.String, y: Schema.Finite},
	Selected: {}
})

export const DetailScroll = Component.define({
	message: ScrollMessage,
	model: Schema.Struct({
		frame: Schema.String,
		id: Schema.optionalKey(Schema.String),
		momentum: Schema.Boolean,
		y: Schema.Finite
	}),
	name: 'DesignDetailScroll',
	props: Schema.Struct({id: Schema.UndefinedOr(Schema.String)}),
	restore: false
}).make({
	init: () => ({frame: '', momentum: false, y: 0}),
	parts: (p, model) => ({
		frame: model.frame,
		measure: p.part(el =>
			el.on('layout', value => {
				if (!Schema.is(ScrollLayout)(value)) return undefined
				const frame = `${value.layout.width}×${value.layout.height}`
				if (model.frame === frame) return undefined
				return ScrollMessage.Measured({frame})
			})
		),
		momentum: p.part((el, id: string) => el.on('momentumScrollBegin', ScrollMessage.MomentumBegan({id}))),
		offset(id: string) {
			if (model.id === id) return model.y
			return undefined
		},
		// The native restore itself sends momentumScrollEnd, but never starts momentum.
		remember: p.part((el, event: ScrollEnd, id: string) =>
			el.on(event, value => {
				if (!Predicate.hasProperty(value, 'y') || !Predicate.isNumber(value.y)) return undefined
				return ScrollMessage.Scrolled({event, id, y: value.y})
			})
		)
	}),
	subscriptions: $ => [Subscription.make(`detail:${$.props.id ?? ''}`, Stream.make(ScrollMessage.Selected()))],
	update: {
		Measured: ($, size) => $.evolve({frame: size.frame}),
		MomentumBegan: ($, sample) => {
			if (sample.id !== $.props.id) return $.model
			return $.evolve({momentum: true})
		},
		Scrolled: ($, sample) => {
			if (sample.id !== $.props.id) return $.model
			if (sample.event === 'momentumScrollEnd' && !$.model.momentum) return $.model
			return $.evolve({id: sample.id, momentum: sample.event === 'scrollEndDrag' && $.model.momentum, y: sample.y})
		},
		Selected: $ => {
			if ($.model.id === $.props.id) return $.model
			return $.set({frame: '', momentum: false, y: 0})
		}
	}
})

export type DetailScrollParts = Component.Headless.Parts<typeof DetailScroll>
