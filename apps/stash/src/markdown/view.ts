import type {Native} from '@effect/ui-native'
import type {Markdown} from '@effect/ui/html'

import {Array, Boolean, Function, Match, Option} from 'effect'

import {nativeStyles} from '@deslop/components/native/theme'
import type {Scheme} from '@deslop/components/styles'

import type {StashScreen} from '#app'

import {isWebLink} from '#notes/shared.ts'

export type H = Native.H<never>
export type Content = Exclude<Native.NoTextInput<never>, readonly unknown[]>

type Inline = Native.TextElement<never, never, Native.TextEvents, 'text'> | string

function inline(h: H, screen: StashScreen, nodes: readonly Markdown.Inline[]): readonly Inline[] {
	return Array.map(nodes, item =>
		Match.valueTags(item, {
			Emphasis: node => h.text.style({fontStyle: 'italic'}).children(inline(h, screen, node.content)),
			HardBreak: Function.constant('\n'),
			Image: node => node.alt,
			InlineCode: node => h.text.style({fontFamily: 'ui-monospace'}).children(node.value),
			Link: node => {
				const text = h.text.children(inline(h, screen, node.content))
				if (!isWebLink(node.url)) return text
				return screen.openLink(
					text.prop('accessibilityRole', 'link').style({textDecorationLine: 'underline'}),
					'press',
					node.url
				)
			},
			Strikethrough: node =>
				h.text.style({textDecorationLine: 'line-through'}).children(inline(h, screen, node.content)),
			Strong: node => h.text.style({fontWeight: '600'}).children(inline(h, screen, node.content)),
			Text: node => node.value
		})
	)
}

export function blocks(
	h: H,
	screen: StashScreen,
	scheme: Scheme,
	nodes: readonly Markdown.Block[]
): readonly Content[] {
	const styles = nativeStyles(scheme)
	function nested(content: readonly Markdown.Block[], key: string) {
		return h.view
			.key(key)
			.style({gap: 8, paddingLeft: 12})
			.children(blocks(h, screen, scheme, content))
	}

	return Array.map(nodes, (block, index) => {
		const key = `${index}`
		return Match.valueTags(block, {
			Blockquote: node => nested(node.blocks, key),
			CodeBlock: node =>
				h.text
					.key(key)
					.style({...styles.body, fontFamily: 'ui-monospace'})
					.prop('selectable', true)
					.children(node.value),
			Heading: node =>
				h.text
					.key(key)
					.style(styles.heading)
					.children(inline(h, screen, node.content)),
			Island: node => nested(node.blocks, key),
			List: node =>
				h.view
					.key(key)
					.style({gap: 8})
					.children(
						Array.map(node.items, (item, position) =>
							h.view
								.key(`${position}`)
								.style({flexDirection: 'row', gap: 8})
								.children(
									h.text
										.style(styles.line)
										.children(
											Boolean.match(node.isOrdered, {
												onFalse: Function.constant('•'),
												onTrue: () => `${Option.getOrElse(node.startNumber, Function.constant(1)) + position}.`
											})
										),
									h.view.style({flex: 1, gap: 6}).children(blocks(h, screen, scheme, item.blocks))
								)
						)
					),
			Paragraph: node =>
				h.text
					.key(key)
					.style(styles.body)
					.prop('selectable', true)
					.children(inline(h, screen, node.content)),
			Table: node =>
				h.view
					.key(key)
					.style({gap: 6})
					.children(
						Array.map([node.headerRow, ...node.bodyRows], (row, rowIndex) =>
							h.view
								.key(`${rowIndex}`)
								.style({flexDirection: 'row', gap: 8})
								.children(
									Array.map(row.cells, (cell, column) =>
										h.text
											.key(`${column}`)
											.style({
												...styles.body,
												flex: 1,
												fontWeight: Boolean.match(rowIndex === 0, {
													onFalse: Function.constant('400' as const),
													onTrue: Function.constant('600' as const)
												})
											})
											.children(inline(h, screen, cell.content))
									)
								)
						)
					),
			ThematicBreak: () => h.view.key(key).style({height: 8})
		})
	})
}
