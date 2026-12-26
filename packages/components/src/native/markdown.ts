import {Array, Function, Option, String, pipe} from 'effect'

import {PlatformColor} from 'react-native'

import {Modifier, SECONDARY} from './modifiers.ts'
import type {TextStyle} from './modifiers.ts'
import type {Leaf} from './pane.ts'
import {system} from './swift-ui.ts'
import type {RowAlignment} from './swift-ui.ts'

import {Block, Inline, inlinesOf, partsOf} from '#src/shared/markdown.ts'

// As many colours as stand in one row beside a small picture, most palettes' own number.
const COLOURS = 5
// Where its words will stand, as wide as each line.
const BONES = [120, 300, 280, 190] as const
const WIDE = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})

// Words of one look within a text; those of a link are Markdown, which SwiftUI opens by itself.
type Run = {readonly isLink: boolean; readonly marks: readonly Modifier[]; readonly text: string}

function font(textStyle: typeof TextStyle.Type, options: {readonly code?: boolean; readonly heading?: boolean} = {}) {
	return Modifier.cases.font.make({
		design: Option.liftPredicate('monospaced' as const, () => options.code === true),
		textStyle: Option.some(textStyle),
		weight: Option.liftPredicate('semibold' as const, () => options.heading === true)
	})
}

function runsOf(text: string, code: Modifier, marks: readonly Modifier[] = []): readonly Run[] {
	return Array.flatMap(
		inlinesOf(text),
		Inline.match({
			Code: found => [{isLink: false, marks: [...marks, code], text: found.text}],
			Colour: colour => [
				{isLink: false, marks: [Modifier.cases.foregroundStyle.make({style: colour.hex})], text: '■ '},
				{isLink: false, marks: [...marks, code], text: colour.hex}
			],
			Emphasis: emphasis => runsOf(emphasis.text, code, [...marks, Modifier.cases.italic.make({})]),
			Link: link => [
				{
					isLink: true,
					marks: [...marks, Modifier.cases.underline.make({isActive: true})],
					text: `[${String.replaceAll(link.text, /[\\`*_[\]<>&]/gu, '\\$&')}](${link.href})`
				}
			],
			Plain: plain => [{isLink: false, marks, text: plain.text}],
			Strong: strong => runsOf(strong.text, code, [...marks, Modifier.cases.bold.make({})])
		})
	)
}

function words<M>(
	text: string,
	textStyle: typeof TextStyle.Type,
	modifiers: readonly Modifier[] = [font(textStyle), WIDE]
) {
	return system
		.Text<M>()
		.prop('modifiers', modifiers)
		.children(
			...Array.map(runsOf(text, font(textStyle, {code: true})), run =>
				system.Text<M>().prop('markdownEnabled', run.isLink).prop('text', run.text).prop('modifiers', run.marks)
			)
		)
}

function column<M>(spacing: number, children: readonly Leaf<M>[]) {
	return system
		.Column<M>()
		.prop('alignment', 'leading')
		.prop('spacing', spacing)
		.prop('modifiers', [WIDE, Modifier.cases.textSelection.make({value: true})])
		.children(...children)
}

function line<M>(
	alignment: typeof RowAlignment.Type,
	children: readonly Leaf<M>[],
	modifiers: readonly Modifier[] = []
) {
	return system
		.Stack<M>()
		.prop('alignment', alignment)
		.prop('spacing', 8)
		.prop('modifiers', modifiers)
		.children(...children)
}

export type MarkdownOptions<M> = {
	// A picture the text places, `small` beside its words.
	readonly picture: (
		picture: {readonly label: string; readonly position: number},
		options: {readonly small: boolean}
	) => Leaf<M>
	readonly text: string
}

// A text an AI wrote in Markdown, its pictures where it places them and a hairline between its parts.
export function markdown<M>(options: MarkdownOptions<M>) {
	const block = Block.match({
		Code: code =>
			system
				.Text<M>()
				.prop('text', code.text)
				.prop('modifiers', [
					font('footnote', {code: true}),
					Modifier.cases.padding.make({
						bottom: Option.some(12),
						leading: Option.some(12),
						top: Option.some(12),
						trailing: Option.some(12)
					}),
					WIDE,
					Modifier.cases.background.make({
						cornerRadius: Option.some(10),
						shape: Option.some('roundedRectangle'),
						style: PlatformColor('secondarySystemBackground')
					})
				]),
		Heading: heading =>
			words<M>(heading.text, heading.minor ? 'subheadline' : 'headline', [
				font(heading.minor ? 'subheadline' : 'headline', {heading: true}),
				WIDE,
				Modifier.cases.accessibilityAddTraits.make({traits: ['isHeader']})
			]),
		List: list =>
			column<M>(
				6,
				Array.map(list.lines, item =>
					line<M>(
						'firstTextBaseline',
						[
							system
								.Text<M>()
								.prop(
									'text',
									Option.match(item.number, {onNone: Function.constant('•'), onSome: number => `${number}.`})
								)
								.prop('modifiers', [
									font('subheadline'),
									SECONDARY,
									Modifier.cases.frame.make({alignment: Option.some('leading'), minWidth: Option.some(12)})
								]),
							words<M>(item.text, 'subheadline')
						],
						[Modifier.cases.padding.make({leading: Option.some(item.depth * 20)})]
					)
				)
			),
		Paragraph: paragraph => words<M>(paragraph.text, 'subheadline'),
		Picture: picture => options.picture(picture, {small: false}),
		Quote: quote =>
			words<M>(quote.text, 'subheadline', [
				font('subheadline'),
				SECONDARY,
				Modifier.cases.padding.make({leading: Option.some(12)}),
				WIDE
			]),
		Swatches: swatches =>
			column<M>(
				10,
				pipe(
					swatches.colours,
					Array.chunksOf(COLOURS),
					Array.map(colours =>
						line<M>(
							'top',
							// The last row's are as wide as the others.
							Array.makeBy(COLOURS, at =>
								// Each over its name and code.
								column<M>(
									2,
									pipe(
										colours,
										Array.get(at),
										Option.match({
											onNone: Array.empty,
											onSome: colour => [
												system
													.Text<M>()
													.prop('text', '')
													.prop('modifiers', [
														Modifier.cases.frame.make({height: Option.some(32)}),
														WIDE,
														Modifier.cases.background.make({
															cornerRadius: Option.some(8),
															shape: Option.some('roundedRectangle'),
															style: colour.hex
														}),
														Modifier.cases.accessibilityHidden.make({hidden: true})
													]),
												system
													.Text<M>()
													.prop('text', colour.name)
													.prop('modifiers', [font('caption2')]),
												system
													.Text<M>()
													.prop('text', colour.hex)
													// Whole in one line, a little smaller where it is narrow.
													.prop('modifiers', [
														font('caption2'),
														SECONDARY,
														Modifier.cases.lineLimit.make({limit: 1}),
														Modifier.cases.minimumScaleFactor.make({factor: 0.7})
													])
											]
										})
									)
								)
							)
						)
					)
				)
			),
		Table: table =>
			system
				.Table<M>()
				.prop('columns', table.head.length)
				// Its last row has no line under it, so what follows stands further off.
				.prop('modifiers', [Modifier.cases.padding.make({bottom: Option.some(8)})])
				.children(
					...Array.map(table.head, cell =>
						words<M>(cell, 'footnote', [font('footnote', {heading: true}), SECONDARY, WIDE])
					),
					...Array.flatMap(table.rows, row =>
						Array.makeBy(table.head.length, at => words<M>(row[at] ?? '', 'footnote'))
					)
				)
	})
	return column<M>(
		14,
		Array.flatMap(partsOf(options.text), part => [
			system.Divider<M>(),
			line<M>('top', [
				...Array.map(Option.toArray(part.aside), picture => options.picture(picture, {small: true})),
				column<M>(10, Array.map(part.blocks, block))
			])
		])
	)
}

// The same while it is read.
export function markdownBones<M>() {
	return column<M>(
		10,
		Array.map(BONES, width =>
			system
				.Text<M>()
				.key(`${width}`)
				.prop('text', ' ')
				.prop('modifiers', [
					font('subheadline'),
					Modifier.cases.frame.make({width: Option.some(width)}),
					Modifier.cases.background.make({
						cornerRadius: Option.some(4),
						shape: Option.some('roundedRectangle'),
						style: PlatformColor('secondarySystemBackground')
					}),
					Modifier.cases.accessibilityHidden.make({hidden: true})
				])
		)
	)
}
