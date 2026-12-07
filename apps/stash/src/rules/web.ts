import {Array, Option} from 'effect'

import type {View} from 'effect/ui'

import {sectionRows} from '@deslop/components/components'
import type {RowOptions} from '@deslop/components/model'
import {problemScreen, shellProblem} from '@deslop/components/shell'
import {BoardNote, BoardPage} from '@deslop/components/web/board'
import {countFormat} from '@deslop/runtime/shared/format'

import type {StashScreen} from '#app'

import type {TagPage} from './screen.ts'

import {Header, components, noteRows} from '#home/web.ts'
import type {WebHost, WebLeaf} from '#home/web.ts'

// A tag's living page: its rules under their headings, each with how many notes it cites, then the notes it was distilled from.
export function TagScreen(h: WebHost, screen: StashScreen, page: TagPage) {
	const header = Header(h, screen, {
		figures: [
			{label: page.tag, value: countFormat.format(page.notes.length)},
			{label: 'Rules', value: countFormat.format(Array.length(Array.flatMap(page.headings, heading => heading.rules)))}
		],
		home: false
	})
	return Option.getOrElse(shellProblem(h, components, screen, Option.some(header)), () => {
		if (screen.failed) return problemScreen(h, components, {header, retry: screen.retry, text: 'Couldn’t load rules'})
		const unwritten = screen.home.loading ? 'Loading rules' : 'No rules yet'
		return BoardPage(h, header, [
			page.written ? undefined : BoardNote(h, 'unwritten', unwritten),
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
							Array.flatMap(heading.rules, rule => [
								// A citation of one note opens its original post in a new tab; of several, it lists them under the rule.
								components.row(h, {
									active: false,
									item: {
										id: rule.key,
										line: '',
										overline: Option.none(),
										problem: Option.none(),
										summary: Option.none(),
										title: rule.rule,
										trailing: Option.some(`[${rule.cited.length}]`)
									},
									...Option.match(rule.post, {
										onNone: () => (rule.cited.length > 1 ? {select: screen.cite} : {}),
										onSome: post =>
											({href: post.link, select: (el, event) => screen.openNote(el, event, post.id)}) satisfies Partial<
												RowOptions<never>
											>
									})
								}),
								...(rule.open ? noteRows(h, screen, rule.cited, Option.some(1)) : Array.empty())
							])
						)
					)
				),
			...sectionRows<WebHost, WebLeaf, View.Content<never>>(
				h,
				components,
				'notes',
				page.title,
				noteRows(h, screen, page.notes, Option.none())
			)
		])
	})
}
