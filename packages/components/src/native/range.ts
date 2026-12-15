import {Array, Option, Predicate} from 'effect'

import {Modifier} from './modifiers.ts'
import {neutralTint} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'

import {compactRangeLabel, rangeLabel} from '#src/shared/format.ts'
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
		readonly standalone?: boolean
	}
) {
	const picker = ui
		.Picker<M>()
		.key(options.key)
		.prop('label', options.label)
		.prop('selection', options.selected)
		.prop('modifiers', [
			...(options.standalone === true
				? [
						Modifier.cases.listRowBackground.make({color: '#00000000'}),
						Modifier.cases.listRowSeparator.make({visibility: 'hidden'})
					]
				: []),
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

// The toolbar shows the compact range. The menu and VoiceOver use the full label.
export function rangeMenu<M>(ui: SwiftUI, options: RangeOptions) {
	return ui
		.Menu<M>()
		.key('range')
		.prop('modifiers', [
			neutralTint,
			Modifier.cases.fixedSize.make({horizontal: true}),
			Modifier.cases.contentShape.make({shape: 'rectangle'}),
			Modifier.cases.accessibilityLabel.make({label: `Range, ${rangeLabel(options.selected)}`})
		])
		.children(
			ui
				.Slot<M>()
				.prop('name', 'label')
				.children(
					ui
						.Text<M>()
						.prop('text', compactRangeLabel(options.selected))
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('body'), weight: Option.some('semibold')}),
							Modifier.cases.monospacedDigit.make({})
						])
				),
			segments<M>(ui, {
				choices: Array.map(options.ranges, id => ({id, label: rangeLabel(id)})),
				choose: options.choose,
				inline: true,
				key: 'range',
				label: 'Range',
				selected: options.selected
			})
		)
}
