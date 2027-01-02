import './system.css'
import './markdown.css'

import {Array, Function, Option, String} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Failed} from './feedback.ts'

import {Block, Inline, cellsOf, inlinesOf, isWide} from '#src/shared/markdown.ts'
import type {CellOptions, Picture} from '#src/shared/markdown.ts'
import type {Press} from '#src/shared/model.ts'
import {PaneRead, paneProblem} from '#src/shared/panes.ts'

// A column with a longer cell than this keeps room for a few words a line, where the table scrolls.
const LONG = 24

function inline<M>(h: Html.H<M>, text: string): readonly View.Input<M>[] {
	return Array.map(
		inlinesOf(text),
		Inline.match({
			Code: code => h.code.children(code.text),
			Colour: colour =>
				h.code.children(
					h.span.class('ui-swatch').style({backgroundColor: colour.hex}).attr('aria-hidden', 'true'),
					colour.hex
				),
			Emphasis: emphasis => h.em.children(...inline(h, emphasis.text)),
			Link: link => h.a.attrs({href: link.href, rel: 'noreferrer', target: '_blank'}).children(link.text),
			Plain: plain => plain.text,
			Strong: strong => h.strong.children(...inline(h, strong.text))
		})
	)
}

export type MarkdownOptions<M> = CellOptions & {
	// One of a row that is as wide as its words; `small` where others share it.
	readonly picture: (picture: Picture, options: {readonly small: boolean}) => View.Input<M>
	readonly read: PaneRead
	readonly retry: Press
	readonly text: string
}

// A text an AI wrote in Markdown, in cells its page packs, its pictures with the words they are about; bones until it is here, or why it is not. A wide table scrolls by itself, never the page.
export function Markdown<M>(h: Html.H<M>, options: MarkdownOptions<M>) {
	const block = Block.match({
		Code: code => h.pre.children(h.code.children(code.text)),
		Heading: heading => (heading.minor ? h.h4 : h.h3).children(...inline(h, heading.text)),
		List: list =>
			h.ul.children(
				...Array.map(list.lines, line =>
					h.li
						.attr('data-depth', `${line.depth}`)
						.children(
							h.span.children(
								Option.match(line.number, {onNone: Function.constant('•'), onSome: number => `${number}.`})
							),
							h.div.children(...inline(h, line.text))
						)
				)
			),
		Paragraph: paragraph => h.p.children(...inline(h, paragraph.text)),
		Pictures: row =>
			h.div
				.class('ui-markdown-row')
				.attr('data-pictures', '')
				.children(
					...Array.map(row.pictures, picture =>
						h.div
							.style({'--shape': `${picture.shape}`})
							.children(options.picture(picture, {small: row.pictures.length > 1}))
					)
				),
		Quote: quote => h.blockquote.children(...inline(h, quote.text)),
		Swatches: swatches =>
			h.ul
				.class('ui-swatches')
				.children(
					...Array.map(swatches.colours, colour =>
						h.li.children(
							h.span.class('ui-swatch').style({backgroundColor: colour.hex}).attr('aria-hidden', 'true'),
							h.span.children(colour.name),
							h.code.children(colour.hex)
						)
					)
				),
		Table: table =>
			// The keyboard scrolls it too.
			h.div
				.class('ui-markdown-table')
				.attrs({'aria-label': 'Table', role: 'region', tabindex: '0'})
				.children(
					h.table.children(
						h.thead.children(
							h.tr.children(
								...Array.map(table.head, (cell, at) =>
									h.th
										.attr(
											'data-long',
											Array.some(table.rows, row => String.length(row[at] ?? '') > LONG) ? '' : undefined
										)
										.children(...inline(h, cell))
								)
							)
						),
						h.tbody.children(
							...Array.map(table.rows, row =>
								h.tr.children(...Array.map(row, cell => h.td.children(...inline(h, cell))))
							)
						)
					)
				)
	})
	return Option.match(paneProblem(options.read), {
		onNone: () =>
			PaneRead.is('Ready')(options.read)
				? h.div
						.key('text')
						.class('ui-markdown')
						.children(
							...Array.map(cellsOf(options.text, options), cell =>
								h.section
									.attrs({'data-cell': '', 'data-wide': isWide(cell) ? '' : undefined})
									.children(...Array.map(cell, block))
							)
						)
				: h.div
						.key('bones')
						.class('ui-markdown-bones')
						.attrs({'aria-label': 'Loading', 'data-cell': '', role: 'status'})
						.children(...Array.makeBy(4, at => h.i.key(`${at}`))),
		onSome: problem =>
			h.div
				.key('failed')
				.attr('data-cell', '')
				.children(Failed(h, problem, options.retry))
	})
}
