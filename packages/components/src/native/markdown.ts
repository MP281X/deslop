import type {Native} from '@effect/ui-native'
import type {Markdown} from '@effect/ui/html'

import {Array, Boolean, Function, Match, Option, String, pipe} from 'effect'

import type {ExpoUi} from './expo-ui.ts'
import {systemText} from './recycled.ts'

export function markdown(system: ExpoUi, isWebLink: (url: string) => boolean) {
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
					Text: node => String.replaceAll(/[\\`*_~[\]]/gu, '\\$&')(node.value)
				})
			),
			Array.join('')
		)
	}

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
						.prop('modifiers', [{$type: 'padding', leading: 12}])
						.children(blocks(node.blocks)),
				CodeBlock: node =>
					system
						.Text<never>()
						.key(key)
						.prop('text', node.value)
						.prop('modifiers', [{$type: 'font', design: 'monospaced', textStyle: 'body'}]),
				Heading: node =>
					systemText<never>(system, inline(node.content), 'headline').prop('markdownEnabled', true).key(key),
				Island: node => column().key(key).children(blocks(node.blocks)),
				List: node =>
					column()
						.key(key)
						.children(
							Array.map(node.items, (row, position) =>
								system
									.Stack<never>()
									.key(`${position}`)
									.children(
										systemText<never>(
											system,
											Boolean.match(node.isOrdered, {
												onFalse: Function.constant('•'),
												onTrue: () => `${Option.getOrElse(node.startNumber, Function.constant(1)) + position}.`
											}),
											'body'
										),
										column().children(blocks(row.blocks))
									)
							)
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
