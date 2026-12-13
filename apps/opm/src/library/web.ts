import {Array, HashSet, Option, pipe} from 'effect'

import type {PaneRead} from '@deslop/components/panes'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {list, row, section} from '@deslop/components/web/split'
import type {ColumnOptions, RowMark} from '@deslop/components/web/split'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'

import type {OpmScreen} from '#app'

import {OpmRoute, shelfOrder} from './screen.ts'
import type {ChapterRow} from './screen.ts'

import {SERIES_NAMES} from '#chapters/contract.ts'

const HUE = 'var(--design-accent-opm)'
const QUIET = 'var(--design-secondary)'

function chapterRow(h: WebHost, screen: OpmScreen, chapter: ChapterRow, options: {cover: boolean}) {
	const mark = chapter.mark
	const cover: ChapterRow['cover'] = chapter.cover
	const symbol = chapter.fresh ? 'New' : ''
	const quiet = chapter.muted ? QUIET : undefined
	return row(h, {
		action:
			mark === undefined
				? undefined
				: screen
						.choose(
							h.button
								.class('split-button')
								.attrs({
									'aria-label': `Mark ${SERIES_NAMES[chapter.series]} ${chapter.data.title} ${mark.label}`,
									type: 'button'
								}),
							'click',
							() => Option.some(mark.id)
						)
						.children(mark.label),
		color: chapter.fresh ? HUE : quiet,
		id: chapter.data.id,
		link: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(screen.href(chapter.data.id)), href => ({
				href,
				open: link => screen.selection.select(link, ROW_OPEN, chapter.data.id)
			}))
		),
		mark:
			options.cover && cover !== undefined && !HashSet.has(screen.failedArt, cover)
				? screen.coverFailed(
						h.img.key(cover).class('split-cover').attrs({alt: '', referrerpolicy: 'no-referrer', src: cover}),
						'error',
						chapter.data.id,
						cover
					)
				: undefined,
		name: chapter.data.title,
		subtitle: chapter.date,
		value: chapter.progress?.text ?? symbol
	})
}

export function home(h: WebHost, screen: OpmScreen) {
	const mark: RowMark = Option.isSome(screen.directory.selection) ? 'chosen' : 'shown'
	return list(h, {
		key: 'home',
		rows: Array.map(shelfOrder(screen.shelves), series => {
			const chapters = screen.shelves[series]
			return section(h, series, SERIES_NAMES[series], [
				...pipe(
					chapters,
					Array.take(3),
					Array.map(chapter => chapterRow(h, screen, chapter, {cover: true}))
				),
				row(h, {
					active: screen.series === series ? mark : undefined,
					id: series,
					link: {
						href: OpmRoute.print(OpmRoute.Library({params: {}, search: {series: Option.some(series)}})),
						open: link => screen.choose(link, ROW_OPEN, () => Option.some(series))
					},
					name: `All ${SERIES_NAMES[series]}`,
					value: `${chapters.length}`
				})
			])
		})
	})
}

export function detail(h: WebHost, screen: OpmScreen, read: PaneRead) {
	return {
		content: () =>
			list(h, {
				key: `chapters:${screen.series}`,
				rows: section(
					h,
					'chapters',
					'',
					Array.map(screen.chapters.rows, chapter => chapterRow(h, screen, chapter, {cover: false}))
				)
			}),
		read,
		subtitle: screen.offline ? SAVED_VIEW : undefined,
		title: screen.chapters.empty ? '' : SERIES_NAMES[screen.series]
	} satisfies ColumnOptions<never>
}
