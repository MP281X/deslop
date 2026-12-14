import {Array, Option, Predicate} from 'effect'

import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {section} from '@deslop/components/native/pane'
import type {Leaf} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Scheme} from '@deslop/components/styles'

import {ProfileScreen} from '#profile/shared.ts'

// Portfolio's own accent, the web's primary in each appearance.
export const ACCENTS = {dark: '#fd7357', light: '#bd4630'} satisfies Record<Scheme, string>

export const PROFILE = 'profile'

// The list's first row, as Settings draws an account: the person's initials in a circle, the name and the role under it.
export function profileRow(scheme: Scheme) {
	return system
		.Labeled<never>()
		.key(PROFILE)
		.prop('modifiers', [
			Modifier.cases.tag.make({tag: PROFILE}),
			Modifier.cases.contentShape.make({shape: 'rectangle'}),
			Modifier.cases.alignmentGuide.make({guide: 'listRowSeparatorLeading', value: 0})
		])
		.children(
			system
				.Slot<never>()
				.prop('name', 'label')
				.children(
					system
						.Stack<never>()
						.prop('spacing', 14)
						.children(
							system
								.Stack<never>()
								.prop('modifiers', [
									Modifier.cases.frame.make({height: Option.some(58), width: Option.some(58)}),
									Modifier.cases.background.make({shape: Option.some('circle'), style: ACCENTS[scheme]}),
									Modifier.cases.accessibilityHidden.make({hidden: true})
								])
								.children(
									system
										.Text<never>()
										.prop('text', ProfileScreen.initials)
										.prop('modifiers', [
											Modifier.cases.font.make({textStyle: Option.some('title3'), weight: Option.some('bold')}),
											// Ink legible on the accent in each appearance.
											Modifier.cases.foregroundStyle.make({style: scheme === 'dark' ? '#2a0d06' : '#ffffff'}),
											// The letters stay inside their circle.
											Modifier.cases.dynamicTypeSize.make({max: 'xxxLarge'})
										])
								),
							system
								.Column<never>()
								.prop('alignment', 'leading')
								.prop('spacing', 2)
								.children(
									system
										.Text<never>()
										.prop('text', ProfileScreen.name)
										.prop('modifiers', [
											Modifier.cases.font.make({textStyle: Option.some('title3'), weight: Option.some('semibold')}),
											Modifier.cases.lineLimit.make({limit: 2})
										]),
									system
										.Text<never>()
										.prop('text', ProfileScreen.profile.title)
										.prop('modifiers', [
											Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
											SECONDARY,
											Modifier.cases.lineLimit.make({limit: 2})
										])
								)
						)
				)
		)
}

// What a detail page is, said once, on the canvas over its cells: the name as the page's title, the line under it, where the person is, and the person's quick contacts. The bar above stays blank.
export function head(options: {
	readonly actions?: readonly Leaf<never>[] | undefined
	readonly line?: string | undefined
	readonly location?: string | undefined
	readonly name: string
}) {
	return section<never>(
		system,
		'head',
		'',
		system
			.Column<never>()
			.key('head')
			.prop('alignment', 'leading')
			.prop('spacing', 4)
			.prop('modifiers', [
				Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)}),
				Modifier.cases.listRowBackground.make({color: '#00000000'})
			])
			.children(
				system
					.Text<never>()
					.prop('text', options.name)
					.prop('modifiers', [
						Modifier.cases.font.make({textStyle: Option.some('title'), weight: Option.some('bold')})
					]),
				Predicate.isNotUndefined(options.line) &&
					system
						.Text<never>()
						.prop('text', options.line)
						.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY]),
				Predicate.isNotUndefined(options.location) &&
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
				Predicate.isNotUndefined(options.actions) &&
					system
						.Stack<never>()
						.prop('spacing', 8)
						.prop('modifiers', [Modifier.cases.padding.make({top: Option.some(8)})])
						.children(options.actions)
			)
	)
}

// An entry's text as one cell: a job's lines as a bulleted list, a project's or a skill area's as paragraphs, and a project's stack quiet under them.
export function prose(entry: {
	readonly bulleted: boolean
	readonly footnote: Option.Option<string>
	readonly lines: readonly string[]
}) {
	return section<never>(
		system,
		'text',
		'',
		system
			.Column<never>()
			.key('text')
			.prop('alignment', 'leading')
			.prop('spacing', 8)
			.prop('modifiers', [
				Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)}),
				Modifier.cases.padding.make({bottom: Option.some(4), top: Option.some(4)})
			])
			.children(
				Array.map(entry.lines, (line, index) => {
					const text = system
						.Text<never>()
						.key(`line:${index}`)
						.prop('text', line)
						.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('body')})])
					if (!entry.bulleted) return text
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
					Option.map(entry.footnote, footnote =>
						system
							.Text<never>()
							.key('footnote')
							.prop('text', footnote)
							.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('footnote')}), SECONDARY])
					)
				)
			)
	)
}
