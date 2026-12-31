import {Array, Option, Predicate, Schema, Struct} from 'effect'

import {shellProblem} from '@deslop/components/shell'
import {TagLink, TagRail} from '@deslop/components/web/article'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {SearchInput} from '@deslop/components/web/controls'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Screen, Shell} from '@deslop/components/web/shell'
import {TileBones, panelLayout} from '@deslop/components/web/tiles'

import type {OpmScreen} from '#app.ts'

import {CHAPTERS, FILTERS, SEARCH_CHAPTERS, sectionPath} from '#library/screen.ts'
import {chapterList} from '#library/web.ts'
import {ChapterReader} from '#reader/web.ts'

export function OpmPage(h: WebHost, screen: OpmScreen) {
	const ui = webComponents<never>()
	return Option.getOrElse(shellProblem(h, ui, screen), () =>
		Screen(h).children(
			Shell(h, {
				account: screen.accountSignOut,
				app: 'opm',
				// Keep the chapters mounted so Back restores their scroll position.
				hidden: Predicate.isNotUndefined(screen.reader),
				list: {
					content: () => chapterList(h, screen),
					// A search spans both series whatever the bar has chosen.
					filters:
						!screen.shelf.searched &&
						TagRail(h, 'Series').children(
							Array.map(FILTERS, filter =>
								screen
									.choose(
										TagLink(h, {
											current: screen.section === filter.id,
											href: sectionPath(filter.id),
											label: filter.label
										}),
										ROW_OPEN,
										filter.id
									)
									.key(filter.id)
							)
						),
					// What the chapters' read stands at: failed and why, waiting or ready.
					read: screen.read,
					title: screen.shelf.searched ? 'Results' : CHAPTERS.label,
					waiting: () => TileBones(h, panelLayout(180), {pictures: true})
				},
				// Remember the scroll position for each filter; what a search found starts at its top.
				listKey: screen.shelf.searched ? undefined : screen.section,
				name: 'OPM',
				// Said only while the chapters are not current: why, or since when.
				notice: Option.getOrUndefined(screen.notice),
				retry: screen.retry,
				search: screen
					.searchInput(SearchInput(h, SEARCH_CHAPTERS), 'input', payload =>
						Option.map(Schema.decodeUnknownOption(Schema.Struct({value: Schema.String}))(payload), Struct.get('value'))
					)
					.value(screen.query)
			}).key('library'),
			Predicate.isNotUndefined(screen.reader) && ChapterReader(h, screen, screen.reader),
			...Option.toArray(accountNotice(h, screen.accountSignOut))
		)
	)
}
