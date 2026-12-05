import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Match, Option, String, pipe} from 'effect'

import type {Markdown} from 'effect/ui/html'

import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {systemText} from '@deslop/components/native/recycled'

import {isWebLink} from '#notes/shared.ts'

const HEADINGS = ['title2', 'title3', 'headline', 'subheadline', 'subheadline', 'footnote'] as const
const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}

function inline(nodes: readonly Markdown.Inline[]): string {
	return pipe(
		nodes,
		Array.map(item =>
			Match.valueTags(item, {
				Emphasis: node => `*${inline(node.content)}*`,
				HardBreak: Function.constant('\n'),
				Image: node => node.alt,
				InlineCode: node => `\`${node.value}\``,
				Link: node => {
					if (!isWebLink(node.url)) return inline(node.content)
					return `[${inline(node.content)}](${node.url})`
				},
				Strikethrough: node => `~~${inline(node.content)}~~`,
				Strong: node => `**${inline(node.content)}**`,
				Text: node => String.replaceAll(node.value, /[\\`*_~[\]]/gu, '\\$&')
			})
		),
		Array.join('')
	)
}

// A note's body as SwiftUI: headings carry the header trait at their level, lists mark each item beside its text, and a task item shows its state as the symbol Reminders uses.
export function noteBlocks(system: ExpoUi) {
	function column() {
		return system.Column<never>().prop('alignment', 'leading').prop('spacing', 8)
	}

	function blocks(nodes: readonly Markdown.Block[]): readonly Exclude<Native.NoTextInput<never>, readonly unknown[]>[] {
		return Array.map(nodes, (item, index) => {
			const key = `${index}`
			return Match.valueTags(item, {
				Blockquote: node =>
					column()
						.key(key)
						.prop('modifiers', [{$type: 'padding', leading: 12}, SECONDARY])
						.children(blocks(node.blocks)),
				CodeBlock: node =>
					system
						.Text<never>()
						.key(key)
						.prop('text', node.value)
						.prop('modifiers', [{$type: 'font', design: 'monospaced', textStyle: 'callout'}]),
				Heading: node =>
					system
						.Text<never>()
						.key(key)
						.prop('text', inline(node.content))
						.prop('markdownEnabled', true)
						.prop('modifiers', [
							{$type: 'font', textStyle: HEADINGS[node.level - 1] ?? 'headline', weight: 'semibold'},
							{$type: 'accessibilityAddTraits', traits: ['isHeader']},
							{$type: 'padding', top: 8}
						]),
				Island: node => column().key(key).children(blocks(node.blocks)),
				List: node =>
					column()
						.key(key)
						.children(
							Array.map(node.items, (row, position) => {
								const label = Option.match(row.checked, {
									onNone: () =>
										Boolean.match(node.isOrdered, {
											onFalse: Function.constant('•'),
											onTrue: () => `${Option.getOrElse(node.startNumber, Function.constant(1)) + position}.`
										}),
									onSome: done =>
										Boolean.match(done, {
											onFalse: Function.constant('circle'),
											onTrue: Function.constant('checkmark.circle.fill')
										})
								})
								return system
									.Stack<never>()
									.key(`${position}`)
									.prop('alignment', 'firstTextBaseline')
									.prop('spacing', 8)
									.children(
										Boolean.match(Option.isNone(row.checked), {
											onFalse: () =>
												system
													.Image<never>()
													.prop('systemName', label)
													.prop('modifiers', [
														{$type: 'font', textStyle: 'body'},
														{
															$type: 'accessibilityLabel',
															label: Boolean.match(label === 'circle', {
																onFalse: Function.constant('Done'),
																onTrue: Function.constant('Not done')
															})
														},
														SECONDARY
													]),
											onTrue: () =>
												systemText<never>(system, label, 'body').prop('modifiers', [
													{$type: 'font', textStyle: 'body'},
													{$type: 'monospacedDigit'},
													{$type: 'frame', alignment: 'trailing', minWidth: 22},
													SECONDARY
												])
										}),
										column().children(blocks(row.blocks))
									)
							})
						),
				Paragraph: node =>
					systemText<never>(system, inline(node.content), 'body').prop('markdownEnabled', true).key(key),
				Table: node =>
					column()
						.key(key)
						.children(
							Array.map([node.headerRow, ...node.bodyRows], (row, i) =>
								system
									.Stack<never>()
									.key(`${i}`)
									.children(
										Array.map(row.cells, cell =>
											systemText<never>(
												system,
												inline(cell.content),
												Boolean.match(i === 0, {
													onFalse: Function.constant('body'),
													onTrue: Function.constant('headline')
												})
											).prop('markdownEnabled', true)
										)
									)
							)
						),
				ThematicBreak: () =>
					system
						.Stack<never>()
						.key(key)
						.prop('modifiers', [{$type: 'frame', height: 8}])
			})
		})
	}

	return {blocks, column}
}
