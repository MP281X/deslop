import {Array, Boolean, Option} from 'effect'

import {font, frame, listStyle, monospacedDigit} from '@expo/ui/swift-ui/modifiers'

import type {RowOptions} from '@deslop/components/model'
import {systemRow} from '@deslop/components/native/expo-ui'
import {failed, loading} from '@deslop/components/native/navigation'
import type {Scheme} from '@deslop/components/styles'

import type {StashScreen} from '#app'

import {SECONDARY, noteRows, section, system, text} from '#home/iphone.ts'
import type {PhoneHost} from '#home/iphone.ts'

// A tag's living page, titled by the tag: its rules under their headings, each with how many notes it cites, then the notes it was distilled from; one spinner until the page is read.
export function TagDetail(h: PhoneHost, screen: StashScreen, scheme: Scheme, page: NonNullable<StashScreen['detail']>) {
	if (page.failed) return failed(system, 'Couldn’t load rules', screen.retry)
	if (!page.written) return loading(system)
	return system
		.List<never>()
		.key(`tag:${page.tag}`)
		.prop('modifiers', [listStyle('insetGrouped')])
		.children(
			Array.isReadonlyArrayEmpty(page.headings) &&
				section('unwritten', '', text('No rules yet', [SECONDARY]).key('unwritten')),
			Array.map(page.headings, heading =>
				section(
					`heading:${heading.heading}`,
					heading.heading,
					Array.flatMap(heading.rules, rule => [
						// A citation of one note opens its original post; of several, it lists them under the rule.
						systemRow(
							h,
							system,
							system
								.Stack<never>()
								.prop('alignment', 'firstTextBaseline')
								.prop('spacing', 8)
								.children(
									text(rule.rule, [font({textStyle: 'body'}), frame({alignment: 'leading', maxWidth: Infinity})]),
									text(`${rule.cited.length}`, [font({textStyle: 'footnote'}), monospacedDigit(), SECONDARY])
								),
							{
								active: false,
								item: {id: rule.key, line: '', title: rule.rule},
								...Option.match(rule.post, {
									onNone: () =>
										Boolean.match(rule.cited.length > 1, {onFalse: () => ({}), onTrue: () => ({select: screen.cite})}),
									onSome: post =>
										({select: (el, event) => screen.openNote(el, event, post.id)}) satisfies Partial<RowOptions<never>>
								})
							},
							true
						),
						...Boolean.match(rule.open, {onFalse: Array.empty, onTrue: () => noteRows(h, screen, scheme, rule.cited)})
					])
				)
			),
			section('notes', 'Notes', noteRows(h, screen, scheme, page.notes))
		)
}
