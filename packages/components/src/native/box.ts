import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, Predicate, pipe} from 'effect'

import {hosted} from './expo-ui.ts'
import type {ExpoUi} from './expo-ui.ts'
import {NO_SEPARATOR} from './row-action.ts'
import {nativeColor} from './theme.ts'

import {keyed} from '#src/shared/components.ts'
import type {ViewOptions} from '#src/shared/components.ts'
import type {Scheme} from '#src/shared/styles.ts'

// The app supplies geometry; SwiftUI draws the stack, including its backdrop and edges.
export function box<M>(
	h: Native.H<M>,
	ui: ExpoUi,
	scheme: Scheme,
	options: ViewOptions,
	children: readonly Native.NoTextInput<M>[]
) {
	const style = options.style ?? {}
	const body = Boolean.match(style.flexDirection === 'row', {
		onFalse: () =>
			ui
				.Column<M>()
				.prop(
					'alignment',
					Boolean.match(style.alignItems === 'center', {
						onFalse: Function.constant('leading'),
						onTrue: Function.constant('center')
					})
				),
		onTrue: () =>
			ui
				.Stack<M>()
				.prop(
					'alignment',
					Boolean.match(style.alignItems === 'center', {
						onFalse: Function.constant('top'),
						onTrue: Function.constant('center')
					})
				)
	})
		.prop('spacing', style.gap ?? 0)
		.prop('modifiers', [
			{
				$type: 'padding',
				bottom: style.paddingBottom ?? style.paddingBlock ?? style.padding ?? 0,
				leading: style.paddingLeft ?? style.paddingInline ?? style.padding ?? 0,
				top: style.paddingTop ?? style.paddingBlock ?? style.padding ?? 0,
				trailing: style.paddingRight ?? style.paddingInline ?? style.padding ?? 0
			},
			{
				$type: 'frame',
				height: Option.getOrUndefined(Option.liftPredicate(style.height, Predicate.isNumber)),
				width: Option.getOrUndefined(Option.liftPredicate(style.width, Predicate.isNumber))
			},
			...Option.toArray(
				pipe(
					style.backgroundColor,
					Option.liftPredicate(Predicate.isString),
					Option.map(color => ({$type: 'background', style: {color: nativeColor(scheme, color), type: 'color'}}))
				)
			),
			...Option.toArray(
				pipe(
					style.borderColor,
					Option.liftPredicate(Predicate.isString),
					Option.map(color => ({$type: 'border', color: nativeColor(scheme, color), width: style.borderWidth ?? 1}))
				)
			),
			{$type: 'cornerRadius', radius: style.borderRadius ?? 0},
			{$type: 'accessibilityHidden', hidden: options.decorative === true}
		])
		.children(Array.map(children, child => hosted(h, ui, child)))
	return keyed(
		ui
			.Host<M>()
			.prop('matchContentsVertical', true)
			.prop('modifiers', [NO_SEPARATOR])
			.style({
				alignSelf: style.alignSelf,
				bottom: style.bottom,
				flex: style.flex,
				flexGrow: style.flexGrow,
				flexShrink: style.flexShrink,
				left: style.left,
				marginBottom: style.marginBottom,
				marginLeft: style.marginLeft,
				marginTop: style.marginTop,
				position: style.position,
				right: style.right,
				top: style.top,
				zIndex: style.zIndex
			})
			.children(body),
		options.key
	)
}
