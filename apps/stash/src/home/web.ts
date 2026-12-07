import {Array, Number, Option, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {sectionRows} from '@deslop/components/components'
import type {PaneLeaf} from '@deslop/components/model'
import {accountNotice, problemScreen, shellProblem} from '@deslop/components/shell'
import {colors, hues} from '@deslop/components/styles'
import {systemColor} from '@deslop/components/system-colors'
import {BoardNote, BoardPage, BoardPanel} from '@deslop/components/web/board'
import {webComponents} from '@deslop/components/web/components'
import {Notice} from '@deslop/components/web/controls'
import {HardHeader} from '@deslop/components/web/header'
import type {Figure} from '@deslop/components/web/header'
import {MirrorChart} from '@deslop/components/web/mirror'
import {Search} from '@deslop/components/web/search'
import {LogoTile} from '@deslop/components/web/tile'
import {countFormat} from '@deslop/runtime/shared/format'
import {TimeFrame, TIME_FRAME_LABELS} from '@deslop/runtime/shared/time'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import {chartOf, mark} from './screen.ts'
import type {noteRow} from './screen.ts'

// How the feed marks a rule a page added and one it rewrote.
const KIND_MARKS = {added: '+', changed: '~', removed: '−'} as const

export type WebHost = Html.H<never>
export type WebLeaf = PaneLeaf<View.Input<never>>

export const components = webComponents<never>({hue: hues.stash})

// What every save the busiest tags don't name is drawn in.
const NEUTRAL = 'var(--design-secondary)'

// The header every page shares: the mark that leads home, the figures, and the account's menu; the home adds its range and search.
export function Header(h: WebHost, screen: StashScreen, options: {figures: readonly Figure[]; home: boolean}) {
	return HardHeader(h, {
		figures: options.figures,
		leading: screen.toolbar
			.choose(h.button.attr('type', 'button'), 'click', () => Option.some('home'))
			.attr('aria-label', 'Stash home')
			.children(h.img.attrs({alt: '', 'data-pixel': '', src: mark}), h.span.children('Stash')),
		...(options.home && {
			range: {
				choose: screen.toolbar.choose,
				items: Array.map(TimeFrame.literals, range => ({
					checked: range === screen.home.range,
					id: range,
					label: range
				})),
				label: 'Range'
			},
			search: Search(h, {
				clear: screen.clearSearch,
				input: screen.searchInput,
				label: 'Search notes',
				value: screen.searchText
			})
		}),
		returnsHome: !options.home,
		toolbar: screen.toolbar
	})
}

// A note's row, under its parent at a depth: its picture, title, and where and when it was saved; it opens the original post in a new tab.
export function noteRows(
	h: WebHost,
	screen: StashScreen,
	rows: readonly ReturnType<typeof noteRow>[],
	depth: Option.Option<number>
) {
	return Array.map(rows, row =>
		components.row(h, {
			active: false,
			cover: LogoTile(h, {
				tint: colors.secondary,
				...Option.match(row.picture, {onNone: () => ({symbol: 'globe'}), onSome: source => ({source})})
			}),
			...Option.match(depth, {onNone: () => ({}), onSome: found => ({depth: found})}),
			item: {
				id: row.id,
				line: row.line,
				overline: Option.none(),
				problem: Option.none(),
				summary: Option.none(),
				title: row.title,
				trailing: Option.none()
			},
			...Option.match(row.link, {onNone: () => ({}), onSome: link => ({href: link, select: screen.openNote})})
		})
	)
}

function noticesOf(h: WebHost, screen: StashScreen) {
	return [
		...Option.toArray(Option.map(screen.actionProblem, text => Notice(h, text, Option.none()))),
		screen.stale && Notice(h, 'Couldn’t refresh Stash', Option.some(screen.retry))
	]
}

// The home without a search: the saves that wait for the person, the chart of what was saved, then each day's new rules.
function FeedPage(
	h: WebHost,
	screen: StashScreen,
	header: ReturnType<typeof Header>,
	chart: ReturnType<typeof chartOf>
) {
	if (screen.home.loading && Array.isReadonlyArrayEmpty(screen.home.notes)) {
		return BoardPage(h, header, [h.progress.key('loading').attr('aria-label', 'Loading notes')])
	}
	return BoardPage(h, header, [
		...noticesOf(h, screen),
		// Saves that wait for the person: shares Stash refused and notes whose read failed, each with Retry.
		...sectionRows<WebHost, WebLeaf, View.Content<never>>(
			h,
			components,
			'refused',
			'Not saved',
			Array.map(screen.home.refused, share =>
				components.row(h, {
					active: false,
					item: {
						id: share.id,
						line: share.message,
						overline: Option.none(),
						problem: Option.none(),
						summary: Option.none(),
						title: share.text,
						trailing: Option.none()
					},
					trailing: components.button(h, {
						disabled: screen.pending,
						label: 'Retry',
						press: (el, event) => screen.retryShare(el, event, share.id)
					})
				})
			)
		),
		...sectionRows<WebHost, WebLeaf, View.Content<never>>(
			h,
			components,
			'failed',
			'Not read',
			Array.map(screen.home.failed, note =>
				components.row(h, {
					active: false,
					item: {
						id: note.id,
						line: note.line,
						overline: Option.none(),
						problem: Option.none(),
						summary: Option.none(),
						title: note.title,
						trailing: Option.none()
					},
					trailing: components.button(h, {
						disabled: screen.pending,
						label: 'Retry',
						press: (el, event) => screen.retryNote(el, event, note.id)
					})
				})
			)
		),
		BoardPanel(
			h,
			'saves',
			MirrorChart(h, {
				down: [],
				height: 'clamp(140px, 24dvh, 360px)',
				label: `Notes saved per slot, ${TIME_FRAME_LABELS[screen.home.range]}, by tag: ${pipe(
					chart.legend,
					Array.map(entry => entry.tag),
					Array.join(', ')
				)}`,
				legend: Array.map(chart.legend, entry => ({color: entry.color, label: entry.tag})),
				slots: chart.slots,
				ticks: chart.ticks,
				up: chart.up,
				whole: true
			})
		),
		Array.isReadonlyArrayEmpty(screen.home.feed) &&
			BoardNote(h, 'quiet', `No new rules in the ${TIME_FRAME_LABELS[screen.home.range]}`),
		...Array.flatMap(screen.home.feed, day =>
			sectionRows<WebHost, WebLeaf, View.Content<never>>(
				h,
				components,
				day.key,
				day.title,
				Array.map(day.rows, row =>
					components.row(h, {
						active: false,
						href: StashRoute.Tag.href({params: {tag: row.tag}, search: {range: Option.some(screen.home.range)}}),
						item: {
							id: row.key,
							line: '',
							overline: Option.none(),
							problem: Option.none(),
							summary: Option.none(),
							title: `${KIND_MARKS[row.kind]} ${row.text}`,
							trailing: Option.none()
						},
						select: (el, event) => screen.openTag(el, event, row.tag, Option.none())
					})
				)
			)
		),
		...Option.toArray(accountNotice(h, components, screen.accountSignOut.problem))
	])
}

// A search shows the pages of the tags it names and the notes it finds in place of the home.
function SearchPage(
	h: WebHost,
	screen: StashScreen,
	header: ReturnType<typeof Header>,
	found: Option.Option.Value<StashScreen['home']['results']>
) {
	return BoardPage(h, header, [
		...noticesOf(h, screen),
		// The pages of the tags the search names come before the notes it finds, in one list.
		...sectionRows<WebHost, WebLeaf, View.Content<never>>(h, components, 'results', '', [
			...Array.map(found.tags, match =>
				components.row(h, {
					active: false,
					cover: LogoTile(h, {symbol: 'note.text', tint: colors.secondary}),
					href: StashRoute.Tag.href({params: {tag: match.tag}, search: {range: Option.some(screen.home.range)}}),
					item: {
						id: `tag:${match.tag}`,
						line: match.line,
						overline: Option.none(),
						problem: Option.none(),
						summary: Option.none(),
						title: `#${match.tag}`,
						trailing: Option.none()
					},
					select: (el, event) => screen.openTag(el, event, match.tag, Option.none())
				})
			),
			...noteRows(h, screen, found.rows, Option.none())
		]),
		found.loading && h.progress.key('searching').attr('aria-label', 'Searching notes'),
		!found.loading &&
			Array.isReadonlyArrayEmpty(found.rows) &&
			Array.isReadonlyArrayEmpty(found.tags) &&
			BoardNote(h, 'none', 'No notes match')
	])
}

// The home: what was saved over the range, stacked by tag, then each day's new rules; a search shows the notes it finds instead.
export function HomePage(h: WebHost, screen: StashScreen) {
	const chart = chartOf(
		screen.home.notes,
		screen.home.range,
		screen.now,
		index => `light-dark(${systemColor('light', index)}, ${systemColor('dark', index)})`,
		NEUTRAL
	)
	// Figures wait for the notes: none read yet, or a failed read, is not zero saved.
	const known = !screen.home.loading && !screen.failed
	const header = Header(h, screen, {
		figures: [
			{label: 'Saved', value: known ? countFormat.format(chart.saved) : '—'},
			{label: 'Read', value: known ? `${Number.round(screen.home.read * 100, 0)}%` : '—'}
		],
		home: true
	})
	return Option.getOrElse(shellProblem(h, components, screen, Option.some(header)), () => {
		if (Option.exists(screen.home.results, found => found.failed)) {
			return problemScreen(h, components, {header, retry: screen.retry, text: 'Couldn’t search notes'})
		}
		if (screen.failed && Option.isNone(screen.home.results)) {
			return problemScreen(h, components, {header, retry: screen.retry, text: 'Couldn’t load Stash'})
		}
		return Option.match(screen.home.results, {
			onNone: () => FeedPage(h, screen, header, chart),
			onSome: found => SearchPage(h, screen, header, found)
		})
	})
}
