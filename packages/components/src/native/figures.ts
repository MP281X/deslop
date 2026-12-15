import {Array, Option, Predicate} from 'effect'

import {Modifier} from './modifiers.ts'
import type {SwiftUI} from './swift-ui.ts'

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
