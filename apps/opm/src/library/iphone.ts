import {Array, Function, HashSet, Option, Predicate, String, pipe} from 'effect'

import {Modifier} from '@deslop/components/native/modifiers'
import {MARK_GAP, list, meter, row, section} from '@deslop/components/native/pane'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile, thumbnail} from '@deslop/components/native/tile'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {OpmScreen} from '#app'

import {SERIES_GLYPHS, listedSeries} from './screen.ts'
import type {ChapterRow} from './screen.ts'

import {SERIES_NAMES} from '#chapters/contract.ts'

// A cover's size in every chapter row, large enough to tell chapters apart at a glance.
const CHAPTER_COVER = {height: 61, width: 42}

// A read chapter recedes: its cover dims and its title turns secondary.
const RECEDED = Modifier.cases.opacity.make({value: 0.45})
const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})

const SUBHEADLINE = Modifier.cases.font.make({textStyle: Option.some('subheadline')})
// A row's name shrinks a little before it gives up its end, where a chapter keeps its number.
const NAME_FIT = Modifier.cases.minimumScaleFactor.make({factor: 0.83})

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
		Option.filter(src => String.isNonEmpty(src) && !HashSet.has(screen.failedArt, src)),
		Option.match({
			onNone: () =>
				system
					.Stack<never>()
					.prop('modifiers', [frame, ...quiet])
					.children(
						LogoTile<never>(system, {scheme, symbol: SERIES_GLYPHS[chapter.series], tint: iphonePalettes[scheme].ink2})
					),
			onSome: src =>
				screen.coverFailed(
					thumbnail<never>(system, src, {
						...options.size,
						background: iphonePalettes[scheme].tile,
						dim: options.quiet,
						progress: true
					}),
					'error',
					chapter.identity,
					src
				)
		})
	)
}

// One line of a row, ending in an ellipsis so the rows beside it keep their height. At accessibility sizes it keeps the whole text.
function line(theme: Theme, value: string, modifiers: readonly Modifier[] = []) {
	return system
		.Text<never>()
		.prop('text', value)
		.prop('modifiers', theme.large ? modifiers : [...modifiers, Modifier.cases.lineLimit.make({limit: 1})])
}

// Progress is a ring beside the date. VoiceOver also gets the exact saved page.
function chapterRow(screen: OpmScreen, theme: Theme, chapter: ChapterRow) {
	const palette = iphonePalettes[theme.scheme]
	const reading = chapter.state === 'reading'

	const text = system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 2)
		.prop('modifiers', [
			Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)}),
			// VoiceOver reads the chapter, its state and where it stands as one, as a Settings row.
			Modifier.cases.accessibilityElement.make({children: 'combine'}),
			Modifier.cases.accessibilityLabel.make({
				label: pipe(
					[chapter.display, chapter.status, chapter.progress?.line ?? chapter.date],
					Array.filter(String.isNonEmpty),
					Array.join(', ')
				)
			})
		])
		.children(
			line(theme, chapter.data.title, [
				...(chapter.muted ? [Modifier.cases.foregroundStyle.make({style: palette.ink2})] : []),
				NAME_FIT
			]),
			String.isNonEmpty(chapter.date) &&
				line(theme, chapter.date, [
					SUBHEADLINE,
					Modifier.cases.monospacedDigit.make({}),
					Modifier.cases.foregroundStyle.make({style: palette.ink2})
				])
		)
	const fresh =
		chapter.fresh &&
		system
			.Image<never>()
			.prop('systemName', 'circle.fill')
			.prop('modifiers', [
				Modifier.cases.font.make({size: Option.some(9)}),
				Modifier.cases.foregroundStyle.make({style: palette[chapter.indicator]}),
				HIDDEN
			])
	return (
		theme.large
			? system.Column<never>().prop('alignment', 'leading').prop('spacing', 8)
			: system.Stack<never>().prop('spacing', MARK_GAP)
	)
		.key(chapter.data.id)
		.prop('modifiers', [
			Modifier.cases.rowAnchor.make({key: chapter.data.id}),
			Modifier.cases.tag.make({tag: chapter.data.id}),
			Modifier.cases.contentShape.make({shape: 'rectangle'})
		])
		.children(
			coverMark(screen, theme.scheme, chapter, {quiet: chapter.muted, size: CHAPTER_COVER}),
			text,
			fresh,
			reading &&
				meter<never>(system, theme.scheme, chapter.ratio, {
					label: chapter.progress?.line ?? chapter.status,
					ring: {size: 20, symbol: ''},
					tone: 'progress'
				}).prop('modifiers', [HIDDEN])
		)
}

export function seriesList(screen: OpmScreen, theme: Theme) {
	return list<never>(system, {
		key: 'series',
		rows: Array.map(listedSeries(screen.shelves), series =>
			row<never>(system, theme, {
				id: series,
				mark: system.Image<never>().prop('systemName', SERIES_GLYPHS[series]).prop('modifiers', [HIDDEN]),
				name: SERIES_NAMES[series]
			})
		),
		selection: {id: Option.some(screen.series), select: screen.seriesChosen}
	})
}

// The covered list can only be seen during the edge swipe, and rebuilding the entire archive on every decoded page blocks the reader. It keeps the rows down to a screen past the chapter open, so the list's scroll position survives until the reader closes.
function coveredRows(screen: OpmScreen) {
	const open = screen.reader?.id
	if (Predicate.isUndefined(open)) return screen.chapters.rows
	return pipe(
		screen.chapters.rows,
		Array.findFirstIndex(chapter => chapter.data.id === open),
		Option.getOrElse(Function.constant(0)),
		at => Array.take(screen.chapters.rows, at + 20)
	)
}

// What a column shows under whose account; nothing to resume until the account is read.
export function placeOf(screen: OpmScreen, shown: string) {
	return String.isEmpty(screen.owner) ? '' : `${screen.owner}:${shown}`
}

// The series chosen, else the one to pick up: every chapter, newest first, under the series' name.
export function chapterList(screen: OpmScreen, theme: Theme) {
	if (screen.chapters.empty) return unavailable<never>(system, {symbol: 'book.closed', title: 'No Chapters'})
	return list<never>(system, {
		key: `chapters:${screen.series}`,
		rows: section<never>(
			system,
			'chapters',
			'',
			Array.map(coveredRows(screen), chapter => chapterRow(screen, theme, chapter))
		),
		selection: {id: Option.none(), select: screen.chapterChosen}
	})
}
