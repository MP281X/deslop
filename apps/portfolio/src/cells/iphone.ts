import {Array, Option} from 'effect'

import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {section} from '@deslop/components/native/pane'
import type {Leaf} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Scheme} from '@deslop/components/tokens'

// Portfolio's own accent, the web's primary in each appearance.
export const ACCENTS = {dark: '#fd7357', light: '#bd4630'} satisfies Record<Scheme, string>

// What the list opens with, on the canvas under the name: the summary, where the person is, and the quick contacts.
export function intro(options: {
	readonly actions: readonly Leaf<never>[]
	readonly location: string
	readonly summary: string
}) {
	return section<never>(
		system,
		'intro',
		'',
		system
			.Column<never>()
			.key('intro')
			.prop('alignment', 'leading')
			.prop('spacing', 6)
			.prop('modifiers', [
				Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)}),
				Modifier.cases.listRowBackground.make({color: 'transparent'})
			])
			.children(
				system
					.Text<never>()
					.prop('text', options.summary)
					.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('body')})]),
				system
					.Stack<never>()
					.prop('spacing', 4)
					.children(
						system
							.Image<never>()
							.prop('systemName', 'mappin.and.ellipse')
							.prop('modifiers', [
								Modifier.cases.font.make({textStyle: Option.some('caption')}),
								SECONDARY,
								Modifier.cases.accessibilityHidden.make({hidden: true})
							]),
						system
							.Text<never>()
							.prop('text', options.location)
							.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('caption')}), SECONDARY])
					),
				system
					.Stack<never>()
					.prop('spacing', 8)
					.prop('modifiers', [Modifier.cases.padding.make({top: Option.some(6)})])
					.children(options.actions)
			)
	)
}

// The system disclosure keeps the job title and its role together as the label.
export function entry(
	options: {readonly id: string; readonly line: string; readonly name: string; readonly open: boolean},
	contents: readonly Leaf<never>[]
) {
	return system
		.DisclosureGroup<never>()
		.key(options.id)
		.prop('isExpanded', options.open)
		.prop('modifiers', [Modifier.cases.rowAnchor.make({key: options.id})])
		.children(
			system
				.Slot<never>()
				.prop('name', 'label')
				.children(
					system
						.Column<never>()
						.prop('alignment', 'leading')
						.prop('spacing', 2)
						.children(
							system
								.Text<never>()
								.prop('text', options.name)
								.prop('modifiers', [
									Modifier.cases.font.make({textStyle: Option.some('body'), weight: Option.some('semibold')})
								]),
							system
								.Text<never>()
								.prop('text', options.line)
								.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY])
						)
				),
			...contents
		)
}

// What an entry holds once open: a job's period over its lines as a bulleted list, a project's description as a paragraph, and its stack quiet under them.
export function prose(item: {
	readonly bulleted: boolean
	readonly footnote: Option.Option<string>
	readonly lines: readonly string[]
	readonly value: Option.Option<string>
}) {
	return system
		.Column<never>()
		.key('text')
		.prop('alignment', 'leading')
		.prop('spacing', 8)
		.prop('modifiers', [
			Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)}),
			Modifier.cases.padding.make({bottom: Option.some(4), top: Option.some(4)})
		])
		.children(
			Option.getOrUndefined(
				Option.map(item.value, period =>
					system
						.Text<never>()
						.key('period')
						.prop('text', period)
						.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('footnote')}), SECONDARY])
				)
			),
			Array.map(item.lines, (line, index) => {
				const text = system
					.Text<never>()
					.key(`line:${index}`)
					.prop('text', line)
					.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('body')})])
				if (!item.bulleted) return text
				return system
					.Stack<never>()
					.key(`bullet:${index}`)
					.prop('alignment', 'firstTextBaseline')
					.prop('spacing', 8)
					.children(
						system
							.Text<never>()
							.prop('text', '•')
							.prop('modifiers', [
								Modifier.cases.font.make({textStyle: Option.some('body')}),
								SECONDARY,
								Modifier.cases.accessibilityHidden.make({hidden: true})
							]),
						text
					)
			}),
			Option.getOrUndefined(
				Option.map(item.footnote, footnote =>
					system
						.Text<never>()
						.key('footnote')
						.prop('text', footnote)
						.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('footnote')}), SECONDARY])
				)
			)
		)
}
