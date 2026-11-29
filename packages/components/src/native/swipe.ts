import {Component, Mount} from '@effect/ui'
import type {Native, NativeHost} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {Array, Boolean, Effect, Function, Option, Predicate, Schema, Stream, pipe} from 'effect'

import {NativeImage} from './design.ts'
import {symbols} from './symbols.gen.ts'

import {RowModel} from '#src/shared/model.ts'
import type {RowOptions, ToolbarMenuItem} from '#src/shared/model.ts'
import {black, hairline, ink, selected, status, styles} from '#src/shared/styles.ts'

const FIGURES = ['tabular-nums'] as const
const ROW_PRESSED_STYLE = {backgroundColor: 'rgba(255,255,255,.1)'}
// The width of a swipe's revealed button.
const SWIPE_WIDTH = 80

// Each new generation scrolls the row's scroll view back to closed, animated.
const CloseSwipe = Mount.make(
	'CloseSwipe',
	{args: {generation: Schema.Finite}},
	(node: NativeHost.NativeNode, _args, changes) =>
		pipe(
			changes,
			Stream.drop(1),
			Stream.runForEach(() => Effect.sync(() => node.host.command(node, 'scrollTo', [0, 0, true]))),
			Effect.as(Component.noop)
		)
)

// A drag let go past half the row's width commits the swipe.
function pastHalf(id: string) {
	return (payload: unknown) => {
		if (!Predicate.hasProperty(payload, 'x') || !Predicate.hasProperty(payload, 'width')) return undefined
		if (!Predicate.isNumber(payload.x) || !Predicate.isNumber(payload.width)) return undefined
		return Boolean.match(payload.x > payload.width / 2, {
			onFalse: Function.constUndefined,
			onTrue: Function.constant(id)
		})
	}
}

// The enabled menu item a VoiceOver custom action names.
function named(items: readonly ToolbarMenuItem[]) {
	return (payload: unknown) => {
		if (!Predicate.hasProperty(payload, 'actionName')) return undefined
		return pipe(
			Array.findFirst(items, item => item.id === payload.actionName && item.disabled !== true),
			Option.map(item => item.id),
			Option.getOrUndefined
		)
	}
}

// The button a swipe reveals: its symbol on the hue, over the room a full swipe pulls open.
function SwipeButton<M>(
	h: Native.H<M>,
	hue: string,
	width: number,
	press: Native.ViewElement<M, never, Native.ViewEvents, 'view'>,
	swipe: {label: string; symbol: string}
) {
	return h.view.style({backgroundColor: hue, flexDirection: 'row', width}).children(
		Pressable(h, {element: press, props: {}})
			.style({alignItems: 'center', justifyContent: 'center', width: SWIPE_WIDTH})
			// VoiceOver reaches the action through the row's own custom actions.
			.prop('accessible', false)
			.children(
				NativeImage<M>()
					.style({height: 22, width: 22})
					.prop('resizeMode', 'contain')
					.prop('source', [{height: 22, scale: 1, uri: swipe.symbol, width: 22}])
					.prop('tintColor', black)
			)
	)
}

export function Row<M, R>(h: Native.H<M>, options: RowOptions<Native.NoTextInput<M, R>>, hue: string = ink) {
	const title = {
		...styles.title,
		color: Boolean.match(options.muted === true, {
			onFalse: Function.constant(styles.title.color),
			onTrue: Function.constant(styles.line.color)
		})
	}
	return RowModel(h, {
		key: options.item.id,
		props: options.item,
		view: row => {
			const trailing = Boolean.match(row.trailing === undefined, {
				onFalse: () => `, ${row.trailing}`,
				onTrue: Function.constant('')
			})
			// The menu's items are the row's VoiceOver custom actions.
			const base = Option.match(Option.fromUndefinedOr(options.actions), {
				onNone: () => h.view,
				onSome: found =>
					found.choose(
						h.view.prop(
							'accessibilityActions',
							Array.map(found.items, item => ({label: item.label, name: item.id}))
						),
						'accessibilityAction',
						named(found.items)
					)
			})
			const element = Option.match(Option.fromUndefinedOr(options.select), {
				onNone: () => base,
				onSome: pick =>
					Pressable(h, {
						element: pick(pick(base, 'accessibilityTap', options.item.id), 'press', options.item.id),
						props: {pressedStyle: ROW_PRESSED_STYLE}
					})
						.prop('accessible', true)
						.prop('accessibilityRole', 'button')
						.prop('accessibilityState', {selected: options.active})
						.prop('accessibilityLabel', `${row.title}, ${row.line}${trailing}`)
			})
			const drawn = element
				.style({
					...styles.row,
					backgroundColor: Boolean.match(options.active, {
						onFalse: Function.constant('transparent'),
						onTrue: Function.constant(selected)
					}),
					width: Boolean.match(row.width === 0, {onFalse: () => row.width, onTrue: Function.constUndefined})
				})
				.children(
					options.cover,
					h.view
						.style({...styles.rowBody, borderTopColor: hairline, borderTopWidth: 0.5})
						.children(
							h.view
								.style(styles.lead)
								.children(
									h.view
										.style(styles.titleLine)
										.children(
											row.status !== undefined && h.view.style({...styles.dot, backgroundColor: status[row.status]}),
											h.text.style(title).prop('numberOfLines', 1).children(row.title)
										),
									row.line !== '' && h.text.style(styles.line).prop('numberOfLines', 1).children(row.line)
								),
							options.trailing ??
								(row.trailing !== undefined &&
									h.text.style({...styles.figure, fontVariant: FIGURES}).children(row.trailing))
						)
				)
			// The row is measured once, then laid in a scroll view of its own width: a drag left reveals the button, a full drag commits.
			return Option.match(
				pipe(
					options.actions,
					Option.fromUndefinedOr,
					Option.flatMap(found =>
						Array.findFirst(found.items, item => {
							if (item.id !== found.swipe || item.disabled === true || item.symbol === undefined) return Option.none()
							return Option.some({actions: found, id: item.id, label: item.label, symbol: item.symbol})
						})
					)
				),
				{
					onNone: () => drawn,
					onSome: swipe =>
						row.measure(h.view, 'layout').children(
							Boolean.match(row.width === 0, {
								onFalse: () =>
									row.settle(
										row.drag(
											row.beginDrag(
												swipe.actions.choose(
													h.scroll
														.horizontal()
														.onMount(CloseSwipe({generation: row.generation}))
														.style({width: row.width})
														.prop('bounces', false)
														.prop('decelerationRate', 'fast')
														.prop('directionalLockEnabled', true)
														.prop('scrollEventThrottle', 16)
														.prop('showsHorizontalScrollIndicator', false)
														.prop('snapToOffsets', [0, SWIPE_WIDTH])
														.children(
															drawn,
															SwipeButton(
																h,
																hue,
																row.width,
																// A press commits, and once it ends the row scrolls closed.
																row.closeSwipe(
																	swipe.actions.choose(h.view, 'press', () => swipe.id),
																	'pressOut'
																),
																{label: swipe.label, symbol: symbols[swipe.symbol]}
															)
														),
													'scrollEndDrag',
													pastHalf(swipe.id)
												),
												'scrollBeginDrag'
											),
											'scroll'
										),
										'momentumScrollEnd'
									),
								onTrue: () => drawn
							})
						)
				}
			)
		}
	})
}
