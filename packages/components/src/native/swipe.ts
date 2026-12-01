import {Component, Mount} from '@effect/ui'
import type {Native, NativeHost} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {Array, Boolean, Effect, Function, Number, Option, Predicate, Schema, Stream, String, pipe} from 'effect'

import {NativeImage} from './host.ts'
import {symbols} from './symbols.gen.ts'
import {nativeStyles} from './theme.ts'
import {ActionMenu} from './toolbar.ts'

import {overlineLogoSize} from '#src/shared/components.ts'
import {ROW_DEPTH_STEP, RowModel} from '#src/shared/model.ts'
import type {RowOptions, ToolbarMenuItem} from '#src/shared/model.ts'
import {palettes} from '#src/shared/styles.ts'
import type {Scheme} from '#src/shared/styles.ts'

const FIGURES = ['tabular-nums'] as const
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
			Array.findFirst(items, item => item.id === payload.actionName),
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
	swipe: {label: string; symbol: string},
	foreground: string,
	leading: boolean
) {
	return h.view.style({backgroundColor: hue, flexDirection: 'row', width}).children(
		Pressable(h, {element: press, props: {}})
			.style({
				alignItems: 'center',
				gap: 2,
				justifyContent: 'center',
				...(leading && {transform: [{scaleX: -1}]}),
				width: SWIPE_WIDTH
			})
			// VoiceOver reaches the action through the row's own custom actions.
			.prop('accessible', false)
			.children(
				NativeImage<M>()
					.style({height: 22, width: 22})
					.prop('resizeMode', 'contain')
					.prop('source', [{height: 22, scale: 1, uri: swipe.symbol, width: 22}])
					.prop('tintColor', foreground),
				leading && h.text.style({color: foreground, fontSize: 13}).children(swipe.label)
			)
	)
}

// The selected fill is opaque so the row can cover the hairline of the one below it.
function rowFill(hue: string, surface: string, part: number) {
	const channels = Array.map([1, 3, 5], offset => {
		function channel(hex: string) {
			return pipe(
				hex,
				String.slice(offset, offset + 2),
				text => Number.parse(`0x${text}`),
				Option.getOrElse(Function.constant(0))
			)
		}
		return `${Number.round(channel(hue) * part + channel(surface) * (1 - part), 0)}`
	})
	return `rgb(${Array.join(channels, ',')})`
}

export type RowHost = typeof RowHost.Type
const RowHost = Schema.Literals(['list', 'menu', 'leading'])

export function Row<M, R>(
	h: Native.H<M>,
	options: RowOptions<Native.NoTextInput<M, R>>,
	hue: string,
	scheme: Scheme,
	system?: RowHost
) {
	const styles = nativeStyles(scheme)
	const palette = palettes[scheme]
	const leading = system === 'leading'
	const hosted = system === 'list' || system === 'menu'
	const mirror = Boolean.match(leading, {onFalse: Function.constUndefined, onTrue: () => [{scaleX: -1}]})
	const lines = Boolean.match(options.select === undefined, {
		onFalse: Function.constant(1),
		onTrue: Function.constUndefined
	})
	const pressedStyle = {backgroundColor: rowFill(hue, palette.surface, 0.18)}
	const selectedStyle = {
		backgroundColor: rowFill(hue, palette.surface, 0.15),
		marginBottom: -0.5,
		paddingBottom: 0.5,
		zIndex: 1
	}
	const title = {
		...styles.title,
		color: Boolean.match(options.muted === true, {
			onFalse: Function.constant(styles.title.color),
			onTrue: Function.constant(styles.line.color)
		})
	}
	const line = {
		...styles.line,
		fontFamily: Boolean.match(options.mono === true, {
			onFalse: Function.constUndefined,
			onTrue: Function.constant('ui-monospace')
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
			const label = pipe(
				[row.overline?.text, row.title, row.line, row.summary, row.overline?.time],
				Array.filter(Predicate.isString),
				Array.filter(part => part !== ''),
				Array.join(', ')
			)
			// Only the menu's enabled items are the row's VoiceOver custom actions.
			const actions = options.actions
			const base = Option.match(Option.fromUndefinedOr(actions), {
				onNone: () => h.view,
				onSome: found => {
					const enabled = Array.filter(found.items, item => item.disabled !== true)
					const trigger = Boolean.match(system === undefined, {
						onFalse: () => h.view,
						onTrue: () => row.openMenu(h.view, 'longPress')
					})
					return found.choose(
						trigger.prop(
							'accessibilityActions',
							Array.map(enabled, item => ({label: item.label, name: item.id}))
						),
						'accessibilityAction',
						named(enabled)
					)
				}
			})
			const element = Option.match(Option.fromUndefinedOr(options.select), {
				onNone: () => {
					if (actions === undefined || hosted) return base
					return Pressable(h, {element: base, props: {pressedStyle}})
				},
				onSome: pick => {
					const accessible = pick(base, 'accessibilityTap', options.item.id)
						.prop('accessible', true)
						.prop('accessibilityRole', 'button')
						.prop('accessibilityState', {selected: options.active})
						.prop('accessibilityLabel', `${label}${trailing}`)
					if (hosted) return accessible
					return Pressable(h, {element: pick(accessible, 'press', options.item.id), props: {pressedStyle}})
				}
			})
			const swipeable = pipe(
				options.actions,
				Option.fromUndefinedOr,
				Option.filter(() => !hosted),
				Option.flatMap(found =>
					Array.findFirst(found.items, item => {
						if (item.id !== found.swipe || item.disabled === true || item.symbol === undefined) return Option.none()
						return Option.some({actions: found, id: item.id, label: item.label, symbol: item.symbol})
					})
				)
			)
			// With a swipe, the scroll view's row carries the highlight.
			const highlight = Boolean.match(options.active && Option.isNone(swipeable), {
				onFalse: Function.constant({backgroundColor: 'transparent'}),
				onTrue: Function.constant(selectedStyle)
			})
			const drawn = element
				.style({
					...styles.row,
					...highlight,
					...(options.depth !== undefined && {paddingStart: styles.row.paddingInline + options.depth * ROW_DEPTH_STEP}),
					...(leading && Option.isSome(swipeable) && row.width > 0 && {transform: mirror}),
					width: Boolean.match(row.width === 0, {onFalse: () => row.width, onTrue: Function.constUndefined})
				})
				.children(
					options.cover,
					h.view
						.style({
							...styles.rowBody,
							borderTopColor: Boolean.match(options.active, {
								onFalse: Function.constant(palette.rule),
								onTrue: Function.constant('transparent')
							}),
							borderTopWidth: Boolean.match(system === 'list', {
								onFalse: Function.constant(0.5),
								onTrue: Function.constant(0)
							})
						})
						.children(
							h.view.style(styles.lead).children(
								row.overline !== undefined &&
									h.view.style(styles.overlineLine).children(
										h.view.style({alignItems: 'center', flexDirection: 'row', flexShrink: 1, gap: 6}).children(
											options.logo !== undefined &&
												NativeImage<M>()
													.style({height: overlineLogoSize, width: overlineLogoSize})
													.prop('resizeMode', 'contain')
													.prop('source', [
														{height: overlineLogoSize, scale: 1, uri: options.logo, width: overlineLogoSize}
													]),
											h.text.style(styles.overline).prop('numberOfLines', lines).children(row.overline.text)
										),
										row.overline.time !== undefined &&
											h.text.style({...styles.summary, fontVariant: FIGURES}).children(row.overline.time)
									),
								h.view
									.style(styles.titleLine)
									.children(
										row.status !== undefined && h.view.style({...styles.dot, backgroundColor: palette[row.status]}),
										h.text.style(title).prop('numberOfLines', lines).children(row.title)
									),
								row.line !== '' &&
									h.text
										.style({
											...line,
											color: Boolean.match(row.status === 'error', {
												onFalse: Function.constant(line.color),
												onTrue: Function.constant(palette.error)
											})
										})
										.prop('numberOfLines', lines)
										.children(row.line),
								row.summary !== undefined && h.text.style(styles.summary).prop('numberOfLines', 2).children(row.summary)
							),
							options.trailing ??
								(row.trailing !== undefined &&
									// A long value wraps past 60% of the row, leaving room for the title beside it.
									h.text
										.style({...styles.figure, flexShrink: 1, fontVariant: FIGURES, maxWidth: '60%', textAlign: 'right'})
										.children(row.trailing))
						),
					system === undefined &&
						row.menuOpen &&
						actions !== undefined &&
						ActionMenu(h, actions.items, actions.choose, row.toggleMenu, scheme)
				)
			// Mirror both the scroller and its contents for a leading swipe, keeping the offset away from closed positive.
			return Option.match(swipeable, {
				onNone: () => drawn,
				onSome: swipe =>
					row
						.measure(h.view, 'layout')
						.style(
							Boolean.match(options.active, {onFalse: Function.constant({}), onTrue: Function.constant(selectedStyle)})
						)
						.children(
							Boolean.match(row.width === 0, {
								onFalse: () =>
									row.settle(
										row.drag(
											row.beginDrag(
												swipe.actions.choose(
													h.scroll
														.horizontal()
														.onMount(CloseSwipe({generation: row.generation}))
														.style({transform: mirror, width: row.width})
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
																{label: swipe.label, symbol: symbols[swipe.symbol]},
																Boolean.match(scheme === 'dark', {
																	onFalse: () => palettes.dark.ink,
																	onTrue: () => palettes.light.ink
																}),
																leading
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
			})
		}
	})
}
