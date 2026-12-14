import {Array, Option, Predicate} from 'effect'

import {Modifier} from './modifiers.ts'
import {neutralTint} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'

import {rangeLabel} from '#src/shared/format.ts'
import type {ToolbarOptions} from '#src/shared/model.ts'

// The range a screen draws over, drawn from the screen's own state with the chart it scopes, so it is there on the first render.
export type RangeOptions = {
	readonly choose: ToolbarOptions['choose']
	readonly ranges: readonly string[]
	readonly selected: string
}

// The range's pull-down: a glass capsule in the label colour, the chosen range as its label beside the system's up-down chevron, over a stock inline picker that checks it. Every range reads as the web and MCP name it, such as "24 h".
export function rangeMenu<M>(ui: SwiftUI, options: RangeOptions) {
	const picker = ui
		.Picker<M>()
		.key('range')
		.prop('label', 'Range')
		.prop('selection', options.selected)
		.prop('modifiers', [Modifier.cases.pickerStyle.make({style: 'inline'}), Modifier.cases.labelsHidden.make({})])
		.children(
			ui
				.Slot<M>()
				.prop('name', 'content')
				.children(
					Array.map(options.ranges, range =>
						ui
							.Text<M>()
							.key(range)
							.prop('text', rangeLabel(range))
							.prop('modifiers', [Modifier.cases.tag.make({tag: range})])
					)
				)
		)
	return ui
		.Menu<M>()
		.key('range')
		.prop('modifiers', [
			Modifier.cases.buttonStyle.make({style: 'glass'}),
			Modifier.cases.buttonBorderShape.make({shape: 'capsule'}),
			Modifier.cases.controlSize.make({size: 'small'}),
			neutralTint,
			Modifier.cases.fixedSize.make({horizontal: true}),
			Modifier.cases.frame.make({minHeight: Option.some(44), minWidth: Option.some(44)}),
			Modifier.cases.contentShape.make({shape: 'rectangle'}),
			Modifier.cases.accessibilityLabel.make({label: `Range, ${rangeLabel(options.selected)}`})
		])
		.children(
			ui
				.Slot<M>()
				.prop('name', 'label')
				.children(
					ui
						.Stack<M>()
						.prop('spacing', 3)
						.children(
							ui
								.Text<M>()
								.prop('text', rangeLabel(options.selected))
								.prop('modifiers', [
									Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('semibold')}),
									Modifier.cases.monospacedDigit.make({})
								]),
							ui
								.Image<M>()
								.prop('systemName', 'chevron.up.chevron.down')
								.prop('modifiers', [
									Modifier.cases.font.make({textStyle: Option.some('caption2'), weight: Option.some('semibold')})
								])
						)
				),
			options.choose(picker, 'selectionChange', event =>
				Predicate.hasProperty(event, 'selection') && Predicate.isString(event.selection)
					? Option.some(event.selection)
					: Option.none()
			)
		)
}
