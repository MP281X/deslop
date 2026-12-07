import {Effect, Number, Option, Predicate, Schema, Stream, pipe} from 'effect'

import {Component, Subscription, UiSchema} from 'effect/ui'
import {Dimensions} from 'react-native'

import type {ExpoUi} from './expo-ui.ts'

type HingeStatus = typeof HingeStatus.Type
const HingeStatus = Schema.Literals(['closed', 'partiallyOpen', 'fullyOpen'])
type HingeEvent = typeof HingeEvent.Type
const HingeEvent = Schema.Struct({
	onHingeChange: Schema.Struct({
		newContext: Schema.Struct({hinge: Schema.OptionFromNullOr(Schema.Struct({status: HingeStatus}))})
	})
})
type Display = typeof Display.Type
const Display = Schema.Literals(['cover', 'inner', 'ordinary'])
type Visibility = typeof Visibility.Type
const Visibility = Schema.Literals(['all', 'automatic', 'doubleColumn', 'detailOnly'])
const DisplayMessage = UiSchema.TaggedEnum({
	Changed: {display: Display, halfOpen: Schema.Boolean},
	Columns: {visibility: Visibility},
	Kept: {},
	Resized: {width: Schema.Finite},
	Settled: {}
})

export const DuoDisplay = Component.define({
	message: DisplayMessage,
	model: Schema.Struct({
		display: Display,
		halfOpen: Schema.Boolean,
		hid: Schema.Boolean,
		previous: Visibility,
		settling: Schema.Boolean,
		visibility: Visibility,
		width: Schema.Finite
	}),
	name: 'DesignDuoDisplay',
	restore: false
}).make({
	// The first frame already has the window's size and pose, so nothing moves when the hinge first reports: only the open Duo is 600 points or more across both ways.
	init: () => {
		const window = Dimensions.get('window')
		return {
			display: Number.min(window.width, window.height) >= 600 ? ('inner' as const) : ('cover' as const),
			halfOpen: false,
			hid: false,
			previous: 'all' as const,
			settling: false,
			visibility: 'all' as const,
			width: window.width
		}
	},
	parts: (p, state) => ({
		...state,
		columns: p.part(el =>
			el.on('columnVisibilityChange', event => {
				if (Predicate.hasProperty(event, 'visibility') && Schema.is(Visibility)(event.visibility)) {
					return DisplayMessage.Columns({visibility: event.visibility})
				}
				return undefined
			})
		),
		size: p.part(el =>
			el.on('layout', event => {
				if (
					Predicate.hasProperty(event, 'layout') &&
					Predicate.hasProperty(event.layout, 'width') &&
					Predicate.isNumber(event.layout.width)
				) {
					return DisplayMessage.Resized({width: event.layout.width})
				}
				return undefined
			})
		),
		watch: p.part(el =>
			el.on('globalEvent', event =>
				pipe(
					Schema.decodeUnknownOption(HingeEvent)(event),
					Option.flatMap(decoded => decoded.onHingeChange.newContext.hinge),
					Option.map(hinge =>
						DisplayMessage.Changed({
							display: hinge.status === 'closed' ? ('cover' as const) : ('inner' as const),
							halfOpen: hinge.status === 'partiallyOpen'
						})
					),
					Option.getOrUndefined
				)
			)
		)
	}),
	// UIKit builds the columns anew when the inner pane mounts and reports them shown, whatever the person had hidden. A rotation reports the sidebar hidden just before its new width.
	subscriptions: $ => [
		$.model.hid &&
			Subscription.make('hid', Stream.fromEffect(Effect.as(Effect.sleep('500 millis'), DisplayMessage.Kept()))),
		$.model.settling &&
			Subscription.make(
				`settling:${$.model.display}:${$.model.halfOpen}:${$.model.width}`,
				Stream.fromEffect(Effect.as(Effect.sleep('1 second'), DisplayMessage.Settled()))
			)
	],
	update: {
		Changed: ($, event) => {
			if ($.model.display === event.display && $.model.halfOpen === event.halfOpen) return $.model
			return $.evolve({display: event.display, halfOpen: event.halfOpen, settling: true})
		},
		Columns: ($, event) => {
			// A hide is always the person's; only the columns shown again are the rebuilt split view's own choice.
			if ($.model.settling && $.model.visibility === 'detailOnly' && event.visibility !== 'detailOnly') return $.model
			if ($.model.visibility !== 'detailOnly' && event.visibility === 'detailOnly') {
				return $.evolve({hid: true, previous: $.model.visibility, visibility: event.visibility})
			}
			return $.evolve({visibility: event.visibility})
		},
		Kept: $ => $.evolve({hid: false}),
		Resized: ($, event) => {
			if ($.model.width === event.width) return $.model
			if ($.model.hid) return $.evolve({hid: false, settling: true, visibility: $.model.previous, width: event.width})
			return $.evolve({settling: true, width: event.width})
		},
		Settled: $ => $.evolve({settling: false})
	}
})

export type DuoDisplayParts = Component.Headless.Parts<typeof DuoDisplay>

export function Hinge<M>(system: ExpoUi, parts: DuoDisplayParts) {
	return system
		.Host<M>()
		.key('hinge')
		.style({height: 1, left: 0, position: 'absolute', top: 0, width: 1})
		.prop('accessibilityElementsHidden', true)
		.prop('pointerEvents', 'none')
		.children(
			parts
				.watch(system.Stack<M>().prop('modifiers', [{$type: 'onHingeChange'}]))
				.children(system.Text<M>().prop('text', ' '))
		)
}
