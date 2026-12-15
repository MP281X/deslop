import {Array, Option, Predicate} from 'effect'

import {Modifier} from './modifiers.ts'
import type {SwiftUI} from './swift-ui.ts'

import {compactRangeLabel} from '#src/shared/format.ts'
import type {ToolbarOptions} from '#src/shared/model.ts'

// The range a screen draws over, drawn from the screen's own state with the chart it scopes, so it is there on the first render.
export type RangeOptions = {
	readonly choose: ToolbarOptions['choose']
	readonly ranges: readonly string[]
	readonly selected: string
}

export function segments<M>(
	ui: SwiftUI,
	options: {
		readonly choices: readonly {readonly id: string; readonly label: string}[]
		readonly choose: ToolbarOptions['choose']
		readonly disabled?: boolean
		readonly inline?: boolean
		readonly key: string
		readonly label: string
		readonly selected: string
	}
) {
	const picker = ui
		.Picker<M>()
		.key(options.key)
		.prop('label', options.label)
		.prop('selection', options.selected)
		.prop('modifiers', [
			Modifier.cases.pickerStyle.make({style: options.inline === true ? 'inline' : 'segmented'}),
			Modifier.cases.labelsHidden.make({}),
			Modifier.cases.disabled.make({disabled: options.disabled === true})
		])
		.children(
			ui
				.Slot<M>()
				.prop('name', 'content')
				.children(
					Array.map(options.choices, choice =>
						ui
							.Text<M>()
							.key(choice.id)
							.prop('text', choice.label)
							.prop('modifiers', [Modifier.cases.tag.make({tag: choice.id})])
					)
				)
		)
	return options.choose(picker, 'selectionChange', event =>
		Predicate.hasProperty(event, 'selection') && Predicate.isString(event.selection)
			? Option.some(event.selection)
			: Option.none()
	)
}

// Native segments keep the selected time window visible without occupying the title bar.
export function rangePicker<M>(ui: SwiftUI, options: RangeOptions) {
	return segments<M>(ui, {
		choices: Array.map(options.ranges, id => ({id, label: compactRangeLabel(id)})),
		choose: options.choose,
		key: 'range',
		label: 'Time range',
		selected: options.selected
	})
}
