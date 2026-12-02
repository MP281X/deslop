import {Array, Function, Match, Option, Order, Predicate, Result, String, pipe} from 'effect'

import {MarkdownParser} from 'effect/ui/html'
import type {Markdown} from 'effect/ui/html'

import {webLinksOnly} from '#notes/shared.ts'

function inlineText(content: readonly Markdown.Inline[]): string {
	return pipe(
		content,
		Array.map(
			Match.valueTags({
				Emphasis: node => inlineText(node.content),
				HardBreak: Function.constant('\n'),
				Image: node => node.alt,
				InlineCode: node => node.value,
				Link: node => inlineText(node.content),
				Strikethrough: node => inlineText(node.content),
				Strong: node => inlineText(node.content),
				Text: node => node.value
			})
		),
		Array.join('')
	)
}

// Keep task markers in the original note text on both hosts; the native list drawing has no checked state.
function hasTask(block: Markdown.Block): boolean {
	if (Predicate.isTagged(block, 'List')) {
		return Array.some(block.items, item => Option.isSome(item.checked) || Array.some(item.blocks, hasTask))
	}
	return (
		(Predicate.isTagged(block, 'Blockquote') || Predicate.isTagged(block, 'Island')) &&
		Array.some(block.blocks, hasTask)
	)
}

export function parseBody(body: string) {
	return pipe(
		Result.try({catch: Function.identity, try: () => MarkdownParser.parseMarkdown(webLinksOnly(body))}),
		Result.filterOrFail(document => !Array.some(document.blocks, hasTask), Function.constVoid),
		Result.map(document => {
			const index = Option.getOrUndefined(
				Array.findFirstIndex(
					document.blocks,
					block => Predicate.isTagged(block, 'Heading') && inlineText(block.content) === 'Key points'
				)
			)
			if (index === undefined) return {blocks: document.blocks}
			const [heading, list] = Array.drop(document.blocks, index)
			if (heading === undefined || !Predicate.isTagged(list, 'List')) return {blocks: document.blocks}
			const points = Array.filterMap(list.items, item => {
				const [paragraph] = item.blocks
				if (item.blocks.length !== 1 || paragraph?._tag !== 'Paragraph') return Result.failVoid
				// Read the first year-shaped parenthesis, not a later date in the same point or a link URL.
				const year = pipe(
					inlineText(paragraph.content),
					String.match(/^[^\n]+? \((\d[^\n()]*)\)/u),
					Option.flatMap(Array.get(1)),
					Option.getOrUndefined
				)
				if (year === undefined || Option.isNone(String.match(year, /^\d{4}$/u))) return Result.failVoid
				return Result.succeed({item, year})
			})
			if (!Array.isArrayNonEmpty(points) || points.length !== list.items.length) return {blocks: document.blocks}
			return {
				blocks: [
					heading,
					{
						...list,
						isOrdered: true,
						items: pipe(
							points,
							Array.sort(Order.mapInput(Order.String, (point: {year: string}) => point.year)),
							Array.map(point => point.item)
						),
						startNumber: Option.some(1)
					},
					...Array.take(document.blocks, index),
					...Array.drop(document.blocks, index + 2)
				] satisfies readonly Markdown.Block[]
			}
		})
	)
}
