import type {Native} from '@effect/ui-native'

import {Boolean, Effect, Function, Number, Option, Predicate, Schema, Stream, pipe} from 'effect'

import {Component, Subscription, UiSchema} from 'effect/ui'
import {Dimensions} from 'react-native'

import type {ExpoUi} from './expo-ui.ts'

type HingeStatus = typeof HingeStatus.Type
const HingeStatus = Schema.Literals(['closed', 'partiallyOpen', 'fullyOpen'])
type HingeEvent = typeof HingeEvent.Type
const HingeEvent = Schema.Struct({
	onHingeChange: Schema.Struct({
		newContext: Schema.Struct({hinge: Schema.NullOr(Schema.Struct({status: HingeStatus}))})
	})
})
type Display = typeof Display.Type
const Display = Schema.Literals(['cover', 'inner', 'ordinary'])
type Region = typeof Region.Type
const Region = Schema.Struct({height: Schema.Finite, width: Schema.Finite, x: Schema.Finite, y: Schema.Finite})
type RegionEvent = typeof RegionEvent.Type
const RegionEvent = Schema.Struct({onGeometryChange: Region})
type Visibility = typeof Visibility.Type
const Visibility = Schema.Literals(['all', 'automatic', 'doubleColumn', 'detailOnly'])
const DisplayMessage = UiSchema.TaggedEnum({
	Changed: {display: Display, halfOpen: Schema.Boolean},
	Chooser: {display: Display, open: Schema.Boolean},
	Columns: {visibility: Visibility},
	Kept: {},
	Measured: {region: Region},
	PresentTransferredChooser: {},
	Resized: {width: Schema.Finite},
	Settled: {}
})

export const DuoDisplay = Component.define({
	message: DisplayMessage,
	model: Schema.Struct({
		chooser: Schema.Literals(['closed', 'open', 'transferring']),
		display: Display,
		halfOpen: Schema.Boolean,
		hid: Schema.Boolean,
		previous: Visibility,
		region: Schema.optionalKey(Region),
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
			chooser: 'closed' as const,
			display: Boolean.match(Number.min(window.width, window.height) >= 600, {
				onFalse: Function.constant('cover' as const),
				onTrue: Function.constant('inner' as const)
			}),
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
		chooserOpen: state.chooser === 'open',
		columns: p.part(el =>
			el.on('columnVisibilityChange', event => {
				if (Predicate.hasProperty(event, 'visibility') && Schema.is(Visibility)(event.visibility)) {
					return DisplayMessage.Columns({visibility: event.visibility})
				}
				return undefined
			})
		),
		dismiss: p.part((el, event: string) =>
			el.on(event, value => {
				if (!Predicate.hasProperty(value, 'isPresented') || value.isPresented !== false) return undefined
				return DisplayMessage.Chooser({display: state.display, open: false})
			})
		),
		measure: p.part(el =>
			el.on('globalEvent', event => {
				if (!Schema.is(RegionEvent)(event)) return undefined
				return DisplayMessage.Measured({region: event.onGeometryChange})
			})
		),
		present: p.part((el, event: string, open: boolean) =>
			el.on(event, DisplayMessage.Chooser({display: state.display, open}))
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
			el.on('globalEvent', event => {
				if (!Schema.is(HingeEvent)(event) || event.onHingeChange.newContext.hinge === null) return undefined
				return DisplayMessage.Changed({
					display: Boolean.match(event.onHingeChange.newContext.hinge.status === 'closed', {
						onFalse: Function.constant('inner' as const),
						onTrue: Function.constant('cover' as const)
					}),
					halfOpen: event.onHingeChange.newContext.hinge.status === 'partiallyOpen'
				})
			})
		)
	}),
	// UIKit can still be presenting the cover's popover when the inner pane mounts, and builds the columns anew and reports them shown, whatever the person had hidden. A rotation reports the sidebar hidden just before its new width.
	subscriptions: $ => [
		$.model.hid &&
			Subscription.make('hid', Stream.fromEffect(Effect.as(Effect.sleep('500 millis'), DisplayMessage.Kept()))),
		$.model.settling &&
			Subscription.make(
				`settling:${$.model.display}:${$.model.halfOpen}:${$.model.width}`,
				Stream.fromEffect(Effect.as(Effect.sleep('1 second'), DisplayMessage.Settled()))
			),
		$.model.chooser === 'transferring' &&
			Subscription.make(
				`chooser:${$.model.halfOpen}`,
				Stream.fromEffect(Effect.as(Effect.sleep('600 millis'), DisplayMessage.PresentTransferredChooser()))
			)
	],
	update: {
		Changed: ($, event) => {
			if ($.model.display === event.display && $.model.halfOpen === event.halfOpen) return $.model
			return $.evolve({
				chooser: Boolean.match(event.display === 'inner', {
					onFalse: Function.constant('closed' as const),
					onTrue: () => {
						if ($.model.display === 'cover' && $.model.chooser === 'open') return 'transferring' as const
						return $.model.chooser
					}
				}),
				display: event.display,
				halfOpen: event.halfOpen,
				settling: true
			})
		},
		Chooser: ($, event) => {
			if ($.model.display !== event.display || (event.open && $.model.chooser === 'transferring')) return $.model
			const chooser = Boolean.match(event.open, {
				onFalse: Function.constant('closed' as const),
				onTrue: Function.constant('open' as const)
			})
			if ($.model.chooser === chooser) return $.model
			return $.evolve({chooser})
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
		Measured: ($, event) => {
			if (event.region.height <= 0 || event.region.width <= 0) return $.model
			return $.evolve({region: event.region})
		},
		PresentTransferredChooser: $ => {
			if ($.model.chooser !== 'transferring') return $.model
			return $.evolve({chooser: 'open'})
		},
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

// Measure the system's primary pane without moving a focused board into a new native view.
export function DuoBoard<M, R>(
	h: Native.H<M>,
	system: ExpoUi,
	duo: DuoDisplayParts,
	content: Native.NoTextInput<M, R>
) {
	const board = h.view.key('board').style({overflow: 'hidden', position: 'absolute'})

	return h.view.style({flex: 1}).children(
		system
			.Host<M>()
			.key('division')
			.style({bottom: 0, left: 0, position: 'absolute', right: 0, top: 0})
			.prop('ignoreSafeArea', 'all')
			.prop('pointerEvents', 'none')
			.prop('accessibilityElementsHidden', true)
			.children(
				system
					.Arrangement<M>()
					.prop('modifiers', [{$type: 'arrangementViewStyle', style: 'split'}])
					.children(
						system
							.Slot<M>()
							.prop('name', 'primary')
							.children(
								duo
									.measure(system.Stack<M>().prop('modifiers', [{$type: 'onGeometryChange'}]))
									.children(system.RNHost<M>().children(h.view.style({flex: 1}).prop('collapsable', false)))
							)
					)
			),
		board
			.style(
				pipe(
					Option.fromUndefinedOr(duo.region),
					Option.filter(() => duo.halfOpen),
					Option.match({
						onNone: Function.constant({bottom: 0, left: 0, right: 0, top: 0}),
						onSome: region => ({height: region.height, left: region.x, top: region.y, width: region.width})
					})
				)
			)
			.children(content)
	)
}
