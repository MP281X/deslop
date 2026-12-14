import {Array, HashSet, Option, Predicate, String, pipe} from 'effect'

import {swipeRow} from '@deslop/components/native/commands'
import {Modifier} from '@deslop/components/native/modifiers'
import {list, opensMark, row, rowAction, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {LOADING, PaneRead, READY, shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {OpmScreen} from '#app'

import {listedSeries} from './screen.ts'
import type {ChapterRow} from './screen.ts'

import {SERIES_NAMES} from '#chapters/contract.ts'

// A glyph for each series when it has no cover: a book for the manga and a globe for the web.
const GLYPHS = {manga: 'book.closed.fill', webcomic: 'globe'} as const

// A cover's size in a row of the home.
const COVER = {height: 42, width: 30}

const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})

// A chapter's cover at a row's size, or the series' glyph in a frame of that size while it has none, so the row keeps its height whichever it draws. A cover that does not load asks for the chapter's art again.
function coverMark(screen: OpmScreen, scheme: Scheme, chapter: ChapterRow) {
	const frame = Modifier.cases.frame.make({height: Option.some(COVER.height), width: Option.some(COVER.width)})
	return pipe(
		Option.fromUndefinedOr(chapter.cover),
		Option.filter(src => !HashSet.has(screen.failedArt, src)),
		Option.match({
			onNone: () =>
				system
					.Stack<never>()
					.prop('modifiers', [frame, HIDDEN])
					.children(
						LogoTile<never>(system, {scheme, symbol: GLYPHS[chapter.series], tint: iphonePalettes[scheme].ink2})
					),
			onSome: src =>
				screen.coverFailed(
					system.sourceImage<never>(src, [frame, Modifier.cases.cornerRadius.make({radius: 6}), HIDDEN]),
					'error',
					chapter.identity,
					src
				)
		})
	)
}

// What a row says after its number: the page reached while part read, else the day it came out.
function stateOf(chapter: ChapterRow) {
	return chapter.progress?.line ?? chapter.date
}

// A chapter newer than any opened: a gold dot after its day.
function freshMark(scheme: Scheme) {
	return system
		.Image<never>()
		.prop('systemName', 'circle.fill')
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('caption2')}),
			Modifier.cases.foregroundStyle.make({style: iphonePalettes[scheme].warning}),
			Modifier.cases.accessibilityLabel.make({label: 'New'})
		])
}

// The chapter to pick up, first: its cover, number, series and page, and the one button into it.
function resumeRow(screen: OpmScreen, theme: Theme, chapter: ChapterRow) {
	const label = chapter.state === 'reading' ? 'Resume' : 'Read'
	return row<never>(system, theme, {
		action: rowAction<never>(system, {disabled: false, label}, el =>
			screen.selection.select(el, 'buttonPress', chapter.data.id)
		),
		id: chapter.data.id,
		mark: coverMark(screen, theme.scheme, chapter),
		name: chapter.data.title,
		subtitle: pipe([SERIES_NAMES[chapter.series], stateOf(chapter)], Array.filter(String.isNonEmpty), Array.join(' · '))
	})
}

// A series' newest chapter: its number over its series, its day, and the reader a tap away.
function latestRow(theme: Theme, chapter: ChapterRow) {
	return row<never>(system, theme, {
		action: chapter.fresh ? freshMark(theme.scheme) : opensMark<never>(system, 'inside'),
		id: chapter.data.id,
		name: chapter.data.title,
		subtitle: SERIES_NAMES[chapter.series],
		value: stateOf(chapter)
	})
}

// The home: the chapter to pick up, then each series, which opens all of it, then each series' newest chapter.
export function home(screen: OpmScreen, theme: Theme, layout: {readonly beside: boolean}) {
	const listed = listedSeries(screen.shelves)
	if (Array.isReadonlyArrayEmpty(listed)) {
		return unavailable<never>(system, {symbol: 'book.closed', title: 'No Chapters'})
	}
	return list<never>(system, {
		key: 'home',
		rows: [
			...Option.toArray(
				Option.map(screen.resume, chapter => section<never>(system, 'resume', '', [resumeRow(screen, theme, chapter)]))
			),
			section<never>(
				system,
				'series',
				'Series',
				// A series: the cover of its newest chapter, its name and how many chapters its list holds.
				Array.map(listed, series =>
					row<never>(system, theme, {
						action: opensMark<never>(system, 'inside'),
						id: series,
						mark: pipe(
							Array.findFirst(screen.shelves[series], chapter => Predicate.isNotUndefined(chapter.cover)),
							Option.orElse(() => Array.head(screen.shelves[series])),
							Option.map(chapter => coverMark(screen, theme.scheme, chapter)),
							Option.getOrUndefined
						),
						name: SERIES_NAMES[series],
						value: `${screen.shelves[series].length}`
					})
				)
			),
			section<never>(
				system,
				'latest',
				'Latest',
				Array.flatMap(listed, series =>
					Option.toArray(Option.map(Array.head(screen.shelves[series]), chapter => latestRow(theme, chapter)))
				)
			)
		],
		selection: {
			id: shownItem<string>({
				beside: layout.beside,
				chosen: screen.directory.selection,
				opensOn: Option.some(screen.series)
			}),
			select: screen.directory.chosen
		}
	})
}

// A chapter in its series' list: its number and name, the page reached or its day, and a gold dot when new. A swipe or a long press marks it read or unread.
function chapterRow(screen: OpmScreen, theme: Theme, chapter: ChapterRow) {
	const palette = iphonePalettes[theme.scheme]
	return swipeRow(system, {
		actions: chapter.mark?.disabled === true ? [] : Array.fromNullishOr(chapter.mark),
		choose: screen.choose,
		content: row<never>(system, theme, {
			action: chapter.fresh ? freshMark(theme.scheme) : undefined,
			id: chapter.data.id,
			name: chapter.data.title,
			subtitle: chapter.name === chapter.data.title ? undefined : chapter.name,
			value: stateOf(chapter)
		}),
		id: chapter.data.id,
		tint: palette.ink
	})
}

// The series chosen, else the one holding the chapter to pick up: every chapter, newest first. The list alone says when the chapters are loading, failed or none, so the detail waits in place and is otherwise empty.
export function detail(screen: OpmScreen, theme: Theme, read: PaneRead) {
	return {
		content: () =>
			list<never>(system, {
				key: `chapters:${screen.series}`,
				rows: section<never>(
					system,
					'chapters',
					'',
					// The covered list can only be seen during the edge swipe. Rebuilding the entire archive on every decoded page blocks the reader.
					Array.map(
						Predicate.isUndefined(screen.reader) ? screen.chapters.rows : Array.take(screen.chapters.rows, 20),
						chapter => chapterRow(screen, theme, chapter)
					)
				),
				selection: {id: Option.none(), select: screen.chapterChosen}
			}),
		large: false,
		// The chapters' failure is the list's to say; the detail only waits with it.
		read: PaneRead.is('Loading')(read) ? LOADING : READY,
		subtitle: screen.notice,
		title: screen.chapters.empty ? '' : SERIES_NAMES[screen.series]
	} satisfies ColumnOptions<never>
}
