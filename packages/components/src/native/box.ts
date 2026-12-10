import type {Native} from '@effect/ui-native'

import {Array, Option, Predicate, pipe} from 'effect'

import {Modifier} from './modifiers.ts'
import {NO_SEPARATOR, hosted} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'
import {nativeColor} from './theme.ts'

import {keyed} from '#src/shared/components.ts'
import type {ViewOptions} from '#src/shared/components.ts'
import type {Scheme} from '#src/shared/styles.ts'

// The app supplies geometry; SwiftUI draws the stack, including its backdrop and edges.
export function box<M>(
	h: Native.H<M>,
	ui: SwiftUI,
	scheme: Scheme,
	options: ViewOptions,
	children: readonly Native.NoTextInput<M>[]
) {
	const style = options.style ?? {}
	const centred = style.alignItems === 'center'
	const rowAlignment = centred ? 'center' : 'top'
	const columnAlignment = centred ? 'center' : 'leading'
	const body = (
		style.flexDirection === 'row'
			? ui.Stack<M>().prop('alignment', rowAlignment)
			: ui.Column<M>().prop('alignment', columnAlignment)
	)
		.prop('spacing', style.gap ?? 0)
		.prop('modifiers', [
			Modifier.cases.padding.make({
				bottom: Option.liftPredicate(
					style.paddingBottom ?? style.paddingBlock ?? style.padding ?? 0,
					Predicate.isNumber
				),
				leading: Option.liftPredicate(
					style.paddingLeft ?? style.paddingInline ?? style.padding ?? 0,
					Predicate.isNumber
				),
				top: Option.liftPredicate(style.paddingTop ?? style.paddingBlock ?? style.padding ?? 0, Predicate.isNumber),
				trailing: Option.liftPredicate(
					style.paddingRight ?? style.paddingInline ?? style.padding ?? 0,
					Predicate.isNumber
				)
			}),
			Modifier.cases.frame.make({
				height: Option.liftPredicate(style.height, Predicate.isNumber),
				width: Option.liftPredicate(style.width, Predicate.isNumber)
			}),
			...Option.toArray(
				pipe(
					style.backgroundColor,
					Option.liftPredicate(Predicate.isString),
					Option.map(color => Modifier.cases.background.make({style: nativeColor(scheme, color)}))
				)
			),
			...Option.toArray(
				pipe(
					style.borderColor,
					Option.liftPredicate(Predicate.isString),
					Option.map(color =>
						Modifier.cases.border.make({content: nativeColor(scheme, color), width: style.borderWidth ?? 1})
					)
				)
			),
			Modifier.cases.cornerRadius.make({radius: style.borderRadius ?? 0}),
			Modifier.cases.accessibilityHidden.make({hidden: options.decorative === true})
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
				pointerEvents: style.pointerEvents,
				position: style.position,
				right: style.right,
				top: style.top,
				zIndex: style.zIndex
			})
			.children(body),
		Option.fromUndefinedOr(options.key)
	)
}
