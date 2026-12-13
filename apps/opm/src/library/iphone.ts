import {Array, HashSet, Option, Predicate, String, pipe} from 'effect'

import {swipeRow} from '@deslop/components/native/commands'
import {Modifier} from '@deslop/components/native/modifiers'
import {list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {packageView, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {LOADING, PaneRead, READY, shownItem} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'

import type {OpmScreen} from '#app'

import {shelfOrder} from './screen.ts'
import type {ChapterRow} from './screen.ts'

import {SERIES_NAMES} from '#chapters/contract.ts'

// A glyph for each series when it has no cover: a book for the manga and a globe for the web.
const GLYPHS = {manga: 'book.closed.fill', webcomic: 'globe'} as const

// A cover's size in every chapter row.
const CHAPTER_COVER = {height: 42, width: 30}

// A read chapter recedes: its cover dims and its title turns secondary.
const RECEDED = Modifier.cases.opacity.make({value: 0.45})
const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})

// A chapter's cover at its row's size, or the series' glyph in a frame of that size while it has none, so the row keeps its height whichever it draws. A cover that does not load asks for the chapter's art again.
function coverMark(
	screen: OpmScreen,
	scheme: Scheme,
	chapter: ChapterRow,
	options: {readonly quiet: boolean; readonly size: typeof CHAPTER_COVER}
) {
	const frame = Modifier.cases.frame.make({
		height: Option.some(options.size.height),
		width: Option.some(options.size.width)
	})
	// The row says its chapter once; its cover only decorates.
	const quiet = options.quiet ? [RECEDED, HIDDEN] : [HIDDEN]
	return pipe(
		Option.fromUndefinedOr(chapter.cover),
		Option.filter(src => !HashSet.has(screen.failedArt, src)),
		Option.match({
			onNone: () =>
				system
					.Stack<never>()
					.prop('modifiers', [frame, ...quiet])
					.children(
						LogoTile<never>(system, {scheme, symbol: GLYPHS[chapter.series], tint: palettes[scheme].secondary})
					),
			onSome: src =>
				screen.coverFailed(
					system.sourceImage<never>(src, [frame, Modifier.cases.cornerRadius.make({radius: 6}), ...quiet]),
					'error',
					chapter.identity,
					src
				)
		})
	)
}

// The chapter's status in one glyph, drawn by OPM's own SwiftUI view at the size of a row's mark.
const ring = packageView<{label: string; size: number; state: ChapterRow['state']; tint: string; value: number}>(
	'ChapterRingView',
	{},
	'OpmReader'
)

// The row's trailing day, or the page reached in gold, beside its status.
function chapterEnd(scheme: Scheme, chapter: ChapterRow) {
	const palette = palettes[scheme]
	const reading = chapter.state === 'reading'
	const text = chapter.progress?.text ?? chapter.date
	return system
		.Stack<never>()
		.prop('spacing', 10)
		.children(
			String.isNonEmpty(text) &&
				system
					.Text<never>()
					.prop('text', text)
					.prop('modifiers', [
						Modifier.cases.font.make({
							textStyle: Option.some('subheadline'),
							weight: Option.some(reading ? 'semibold' : 'regular')
						}),
						Modifier.cases.monospacedDigit.make({}),
						Modifier.cases.foregroundStyle.make({style: reading ? palette.accent.opm : palette.secondary}),
						Modifier.cases.lineLimit.make({limit: 1}),
						...(reading ? [Modifier.cases.accessibilityLabel.make({label: chapter.progress?.line ?? text})] : [])
					]),
			// The ring fills as pages are read; a new chapter is a gold dot, an unopened one an empty ring, a read one a check.
			ring<never>()
				.key('ring')
				.prop('value', chapter.ratio)
				.prop('state', chapter.state)
				.prop('tint', palette.accent.opm)
				.prop('size', 18)
				.prop('label', chapter.status)
		)
}

// A chapter: its cover, number and name, its day or the page reached in gold, and its status; a read chapter recedes. A swipe or a long press marks it read or unread.
function chapterRow(screen: OpmScreen, theme: Theme, chapter: ChapterRow) {
	const palette = palettes[theme.scheme]
	return swipeRow(system, {
		actions: chapter.mark?.disabled === true ? [] : Array.fromNullishOr(chapter.mark),
		choose: screen.choose,
		content: row<never>(system, theme, {
			action: chapterEnd(theme.scheme, chapter),
			color: chapter.muted ? palette.secondary : undefined,
			id: chapter.data.id,
			mark: coverMark(screen, theme.scheme, chapter, {quiet: chapter.muted, size: CHAPTER_COVER}),
			name: chapter.display
		}),
		id: chapter.data.id,
		tint: palette.accent.opm
	})
}

// Each series under its name, which opens all of it, and its newest three chapters, which open directly.
export function home(screen: OpmScreen, theme: Theme, layout: {readonly beside: boolean}) {
	const order = shelfOrder(screen.shelves)
	if (Array.isReadonlyArrayEmpty(order)) {
		return unavailable<never>(system, {symbol: 'book.closed', title: 'No Chapters'})
	}
	return list<never>(system, {
		key: 'home',
		rows: Array.map(order, series => {
			const chapters = screen.shelves[series]
			return section<never>(system, series, '', [
				// The series' name with a gold chevron: choosing it opens every chapter of the series.
				system
					.Stack<never>()
					.key(series)
					.prop('spacing', 8)
					.prop('modifiers', [
						Modifier.cases.tag.make({tag: series}),
						Modifier.cases.contentShape.make({shape: 'rectangle'}),
						Modifier.cases.alignmentGuide.make({guide: 'listRowSeparatorLeading', value: 0})
					])
					.children(
						system
							.Text<never>()
							.prop('text', SERIES_NAMES[series])
							.prop('modifiers', [
								Modifier.cases.font.make({textStyle: Option.some('title3'), weight: Option.some('semibold')}),
								Modifier.cases.accessibilityLabel.make({
									label: `All ${chapters.length} ${SERIES_NAMES[series]} chapters`
								})
							]),
						system.Spacer<never>().prop('minLength', 0),
						system
							.Image<never>()
							.prop('systemName', 'chevron.right')
							.prop('color', palettes[theme.scheme].accent.opm)
							.prop('modifiers', [
								Modifier.cases.font.make({textStyle: Option.some('body'), weight: Option.some('semibold')}),
								HIDDEN
							])
					),
				...pipe(
					chapters,
					Array.take(3),
					Array.map(chapter => chapterRow(screen, theme, chapter))
				)
			])
		}),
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

// The series chosen, else the one the home lists first: its name, large, titles every chapter, newest first. The list alone says when the chapters are loading, failed or none, so the detail waits in place and is otherwise empty.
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
		subtitle: screen.offline ? SAVED_VIEW : undefined,
		title: screen.chapters.empty ? '' : SERIES_NAMES[screen.series]
	} satisfies ColumnOptions<never>
}
