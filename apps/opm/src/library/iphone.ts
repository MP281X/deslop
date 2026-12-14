import {Array, Function, HashSet, Option, Predicate, String, pipe} from 'effect'

import {swipeRow} from '@deslop/components/native/commands'
import {Modifier} from '@deslop/components/native/modifiers'
import {MARK_GAP, list, meter, opensMark, row, section, stateMark} from '@deslop/components/native/pane'
import type {Leaf} from '@deslop/components/native/pane'
import type {ColumnLayout, ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile, thumbnail} from '@deslop/components/native/tile'
import {LOADING, PaneRead, READY, shownItem} from '@deslop/components/panes'
import {iphonePalettes, stateTone} from '@deslop/components/tokens'
import type {Scheme, State} from '@deslop/components/tokens'

import type {OpmScreen} from '#app'

import {listedSeries, resumeOf} from './screen.ts'
import type {ChapterRow} from './screen.ts'

import {SERIES_NAMES} from '#chapters/contract.ts'
import {RESUME} from '#navigation/screen.ts'

// A glyph for each series when it has no cover: a book for the manga and a globe for the web.
const GLYPHS = {manga: 'book.closed.fill', webcomic: 'globe'} as const

// A cover's size in every chapter row.
const CHAPTER_COVER = {height: 42, width: 30}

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
		Option.filter(src => !HashSet.has(screen.failedArt, src)),
		Option.match({
			onNone: () =>
				system
					.Stack<never>()
					.prop('modifiers', [frame, ...quiet])
					.children(
						LogoTile<never>(system, {scheme, symbol: GLYPHS[chapter.series], tint: iphonePalettes[scheme].ink2})
					),
			onSome: src =>
				screen.coverFailed(
					thumbnail<never>(system, src, {...options.size, dim: options.quiet}),
					'error',
					chapter.identity,
					src
				)
		})
	)
}

function chapterMark(scheme: Scheme, chapter: ChapterRow) {
	if (chapter.state === 'new' || chapter.state === 'read') {
		return stateMark<never>(system, scheme, chapter.state === 'new' ? 'new' : 'healthy', chapter.status)
	}
	return meter<never>(system, scheme, chapter.state === 'unread' ? 0 : chapter.ratio, {
		label: chapter.status,
		ring: 18,
		tone: 'progress'
	})
}

function chapterEnd(scheme: Scheme, chapter: ChapterRow) {
	const palette = iphonePalettes[scheme]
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
						Modifier.cases.foregroundStyle.make({style: reading ? palette.progress : palette.ink2}),
						Modifier.cases.lineLimit.make({limit: 1}),
						...(reading ? [Modifier.cases.accessibilityLabel.make({label: chapter.progress?.line ?? text})] : [])
					]),
			chapterMark(scheme, chapter)
		)
}

// A chapter: its cover, number and name, its day or the page reached in blue, and its status; a read chapter recedes. A swipe or a long press marks it read or unread.
function chapterRow(screen: OpmScreen, theme: Theme, chapter: ChapterRow) {
	const palette = iphonePalettes[theme.scheme]
	return swipeRow(system, {
		actions: chapter.mark?.disabled === true ? [] : Array.fromNullishOr(chapter.mark),
		choose: screen.choose,
		content: row<never>(system, theme, {
			action: chapterEnd(theme.scheme, chapter),
			color: chapter.muted ? palette.ink2 : undefined,
			id: chapter.data.id,
			mark: coverMark(screen, theme.scheme, chapter, {quiet: chapter.muted, size: CHAPTER_COVER}),
			name: chapter.display
		}),
		id: chapter.data.id,
		tint: palette.ink
	})
}

// A home row that opens what it names: its cover, its lines over how far it is read, anything it reports, and the system's chevron. At accessibility sizes the parts stack so the text keeps the full width.
function homeRow(
	theme: Theme,
	options: {
		readonly end?: Leaf<never>
		readonly id: string
		readonly lines: readonly Leaf<never>[]
		readonly mark: Leaf<never>
	}
) {
	const text = system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 2)
		.prop('modifiers', [
			Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)}),
			// VoiceOver reads the lines and the bar as one, as a Settings row.
			Modifier.cases.accessibilityElement.make({children: 'combine'})
		])
		.children(...options.lines)
	return (
		theme.large
			? system.Column<never>().prop('alignment', 'leading').prop('spacing', 8)
			: system.Stack<never>().prop('spacing', MARK_GAP)
	)
		.key(options.id)
		.prop('modifiers', [
			Modifier.cases.rowAnchor.make({key: options.id}),
			Modifier.cases.tag.make({tag: options.id}),
			Modifier.cases.contentShape.make({shape: 'rectangle'})
		])
		.children(options.mark, text, options.end, opensMark<never>(system, 'inside'))
}

// One line of a home row, ending in an ellipsis so the rows beside it keep their height. At accessibility sizes it keeps the whole text.
function line(theme: Theme, value: string, modifiers: readonly Modifier[] = []) {
	return system
		.Text<never>()
		.prop('text', value)
		.prop('modifiers', theme.large ? modifiers : [...modifiers, Modifier.cases.lineLimit.make({limit: 1})])
}

// How far a chapter is read, on the scale every chapter shares: empty until opened, full once read.
function readBar(scheme: Scheme, chapter: ChapterRow) {
	return system
		.Stack<never>()
		.prop('modifiers', [Modifier.cases.padding.make({top: Option.some(6)})])
		.children(
			meter<never>(system, scheme, chapter.ratio, {
				label: chapter.status,
				tone: chapter.state === 'read' ? 'healthy' : 'progress'
			})
		)
}

// The chapter to pick up, first: a larger cover, its number, its series and the page reached in the progress colour, and how far it is read. The toolbar's Resume opens it too.
function resumeRow(screen: OpmScreen, theme: Theme, chapter: ChapterRow) {
	const palette = iphonePalettes[theme.scheme]
	const secondary = Modifier.cases.foregroundStyle.make({style: palette.ink2})
	const position = Predicate.isUndefined(chapter.progress) ? chapter.date : String.uncapitalize(chapter.progress.line)
	const series = SERIES_NAMES[chapter.series]
	return homeRow(theme, {
		// The same chapter can also be the latest release. Keep the two scroll targets distinct.
		id: RESUME,
		lines: [
			line(theme, chapter.data.title, [Modifier.cases.font.make({textStyle: Option.some('headline')}), NAME_FIT]),
			system
				.Stack<never>()
				.prop('spacing', 4)
				.children(
					line(theme, String.isNonEmpty(position) ? `${series} ·` : series, [SUBHEADLINE, secondary]),
					line(theme, position, [
						SUBHEADLINE,
						Modifier.cases.monospacedDigit.make({}),
						Modifier.cases.foregroundStyle.make({style: chapter.state === 'reading' ? palette.progress : palette.ink2})
					])
				),
			readBar(theme.scheme, chapter)
		],
		mark: coverMark(screen, theme.scheme, chapter, {quiet: false, size: {height: 77, width: 54}})
	})
}

// A series' newest chapter: its cover, its number over its series and day, how far it is read, and its state. A swipe or a long press marks it read or unread.
function latestRow(screen: OpmScreen, theme: Theme, chapter: ChapterRow) {
	const palette = iphonePalettes[theme.scheme]
	const secondary = Modifier.cases.foregroundStyle.make({style: palette.ink2})
	// The chapter's state as a colour and a word: new, part read, read or not opened.
	const state = (
		{new: 'new', read: 'healthy', reading: 'progress', unread: 'inactive'} as const satisfies Record<
			ChapterRow['state'],
			State
		>
	)[chapter.state]
	return swipeRow(system, {
		actions: chapter.mark?.disabled === true ? [] : Array.fromNullishOr(chapter.mark),
		choose: screen.choose,
		content: homeRow(theme, {
			// The chapter's state in its colour: its symbol and its word, read once.
			end: system
				.Stack<never>()
				.prop('spacing', 4)
				.prop('modifiers', [
					Modifier.cases.accessibilityElement.make({children: 'ignore'}),
					Modifier.cases.accessibilityLabel.make({label: chapter.status}),
					Modifier.cases.fixedSize.make({horizontal: true})
				])
				.children(
					stateMark<never>(system, theme.scheme, state, chapter.status).prop('modifiers', [
						Modifier.cases.font.make({textStyle: Option.some('caption2')}),
						Modifier.cases.foregroundStyle.make({style: palette[stateTone(state)]})
					]),
					line(theme, chapter.status, [
						SUBHEADLINE,
						Modifier.cases.foregroundStyle.make({style: palette[stateTone(state)]})
					])
				),
			id: chapter.data.id,
			lines: [
				line(theme, chapter.data.title, chapter.muted ? [secondary, NAME_FIT] : [NAME_FIT]),
				line(
					theme,
					pipe([SERIES_NAMES[chapter.series], chapter.date], Array.filter(String.isNonEmpty), Array.join(' · ')),
					[SUBHEADLINE, secondary]
				),
				readBar(theme.scheme, chapter)
			],
			mark: coverMark(screen, theme.scheme, chapter, {quiet: chapter.muted, size: CHAPTER_COVER})
		}),
		id: chapter.data.id,
		tint: palette.ink
	})
}

// The home: the chapter to pick up, then each series, which opens all of it, then each series' newest chapter.
export function home(screen: OpmScreen, theme: Theme, layout: ColumnLayout) {
	const listed = listedSeries(screen.shelves)
	if (Array.isReadonlyArrayEmpty(listed)) {
		return unavailable<never>(system, {symbol: 'book.closed', title: 'No Chapters'})
	}
	const selected = shownItem<string>({
		beside: layout.beside,
		chosen: screen.directory.selection,
		opensOn: Option.some(screen.series)
	})
	const palette = iphonePalettes[theme.scheme]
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
				// A series: the cover of the chapter to pick up in it, that chapter and its page, how far it is read, and how many chapters the series holds.
				Array.map(listed, series => {
					const chapters = screen.shelves[series]
					const resume = resumeOf(chapters)
					const secondary = Modifier.cases.foregroundStyle.make({
						style: Option.contains(selected, series) ? palette.ink : palette.ink2
					})
					return homeRow(theme, {
						end: line(theme, `${chapters.length}`, [secondary, Modifier.cases.monospacedDigit.make({})]),
						id: series,
						lines: [
							line(theme, SERIES_NAMES[series], [NAME_FIT]),
							...Option.toArray(
								Option.map(resume, chapter =>
									line(
										theme,
										pipe(
											[chapter.data.title, String.uncapitalize(chapter.progress?.line ?? '')],
											Array.filter(String.isNonEmpty),
											Array.join(' · ')
										),
										[SUBHEADLINE, secondary, Modifier.cases.monospacedDigit.make({})]
									)
								)
							),
							...Option.toArray(Option.map(resume, chapter => readBar(theme.scheme, chapter)))
						],
						mark: Option.getOrUndefined(
							Option.map(resume, chapter =>
								coverMark(screen, theme.scheme, chapter, {quiet: false, size: CHAPTER_COVER})
							)
						)
					})
				})
			),
			section<never>(
				system,
				'latest',
				'Latest',
				Array.flatMap(listed, series =>
					Option.toArray(Option.map(Array.head(screen.shelves[series]), chapter => latestRow(screen, theme, chapter)))
				)
			)
		],
		selection: {id: selected, select: screen.directory.chosen}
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
					Array.map(coveredRows(screen), chapter => chapterRow(screen, theme, chapter))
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
