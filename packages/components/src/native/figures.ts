import {Array, Option, Predicate} from 'effect'

import {Modifier, SECONDARY} from './modifiers.ts'
import type {SwiftUI} from './swift-ui.ts'

// A number beside the chart's own in its header, such as a machine's disk beside its memory, in its state's colour when it has one.
export type FigureOptions = {readonly color?: string | undefined; readonly label: string; readonly value: string}

// A figure in a chart's header: a number large, in its state's colour when it has one; an out-of-date number keeps its space, and one that changes, as a finger crosses the chart or a read lands, rolls its digits in place.
export function figureValue<M>(
	ui: SwiftUI,
	value: string,
	look: {readonly color?: string | undefined; readonly held: boolean}
) {
	return ui
		.Text<M>()
		.prop('text', value)
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('title2'), weight: Option.some('bold')}),
			Modifier.cases.monospacedDigit.make({}),
			Modifier.cases.contentTransition.make({transitionType: 'numericText'}),
			...(Predicate.isUndefined(look.color)
				? Array.empty<Modifier>()
				: [Modifier.cases.foregroundStyle.make({style: look.color})]),
			...(look.held
				? [Modifier.cases.opacity.make({value: 0}), Modifier.cases.accessibilityHidden.make({hidden: true})]
				: Array.empty<Modifier>())
		])
}

// A figure in a column of its own, its label under it, as the header of a chart with more than one number.
export function figureColumn<M>(ui: SwiftUI, figure: FigureOptions, options: {readonly held: boolean}) {
	return ui
		.Column<M>()
		.key(figure.label)
		.prop('alignment', 'leading')
		.prop('spacing', 0)
		.children(
			figureValue<M>(ui, figure.value, {color: figure.color, held: options.held}),
			ui
				.Text<M>()
				.prop('text', figure.label)
				.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY])
		)
}
