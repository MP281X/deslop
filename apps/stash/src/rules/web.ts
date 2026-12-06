import {Array, Boolean, Function} from 'effect'

import type {View} from 'effect/ui'

import {sectionRows} from '@deslop/components/components'
import {problemScreen, shellProblem} from '@deslop/components/shell'
import {BoardNote, BoardPage} from '@deslop/components/web/board'
import {countOf} from '@deslop/runtime/shared/format'

import type {StashScreen} from '#app'

import type {TagPage} from './screen.ts'

import {Header, components, noteRows} from '#home/web.ts'
import type {WebHost, WebLeaf} from '#home/web.ts'

// A tag's living page: its rules under their headings, each with how many notes it cites, then the notes it was distilled from.
export function TagScreen(h: WebHost, screen: StashScreen, page: TagPage) {
	const header = Header(h, screen, {
		figures: [
			{label: page.tag, value: countOf(page.notes.length)},
			{label: 'Rules', value: countOf(Array.length(Array.flatMap(page.headings, heading => heading.rules)))}
		],
		home: false
	})
	const problem = shellProblem(h, components, screen, header)
	if (problem !== undefined) return problem
	if (screen.failed) return problemScreen(h, components, {header, retry: screen.retry, text: 'Couldn’t load rules'})
	return BoardPage(h, header, [
		Boolean.match(page.written, {
			onFalse: () =>
				BoardNote(
					h,
					'unwritten',
					Boolean.match(screen.home.loading, {
						onFalse: Function.constant('No rules yet'),
						onTrue: Function.constant('Loading rules')
					})
				),
			onTrue: Function.constUndefined
		}),
		// A tag's rules are its content: each shows whole at every width, where a row's title would be cut.
		h.div
			.key('rules')
			.class('design-stash-rules')
			.children(
				Array.flatMap(page.headings, heading =>
					sectionRows<WebHost, WebLeaf, View.Content<never>>(
						h,
						components,
						`heading:${heading.heading}`,
						heading.heading,
						Array.map(heading.rules, (rule, index) =>
							components.row(h, {
								active: false,
								item: {id: `${heading.heading}:${index}`, line: '', title: rule.rule, trailing: `[${rule.cited}]`}
							})
						)
					)
				)
			),
		...sectionRows<WebHost, WebLeaf, View.Content<never>>(
			h,
			components,
			'notes',
			page.title,
			noteRows(h, screen, page.notes)
		)
	])
}
