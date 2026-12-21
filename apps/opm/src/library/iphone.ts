import {Array, Function, HashSet, Option, Predicate, String, pipe} from 'effect'

import {STATUS, noneFor, readingOf} from '@deslop/components/format'
import {Modifier, SECONDARY, listSurface} from '@deslop/components/native/modifiers'
import {MONO_VALUE, list, row, section} from '@deslop/components/native/pane'
import {sectionsOf} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile, thumbnail} from '@deslop/components/native/tile'
import {STATE_SYMBOLS, sectionOf} from '@deslop/components/sections'
import {APP_TINTS, iphonePalettes} from '@deslop/components/tokens'

import type {OpmScreen} from '#app'

import {CONTINUE, NO_CHAPTERS, SECTIONS, SERIES_GLYPHS, foundGroups, newOf, rowMeta} from './screen.ts'
import type {ChapterRow} from './screen.ts'

// A chapter's cover in its row, large enough to tell chapters apart at a glance; the pinned Continue row leads taller.
const COVER = {height: 48, width: 34}
const PINNED_COVER = {height: 60, width: 42}

const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})
const ONE_LINE = Modifier.cases.lineLimit.make({limit: 1})

const PLACEHOLDER_MODIFIERS = [
	Modifier.cases.redacted.make({reasons: ['placeholder']}),
	Modifier.cases.disabled.make({disabled: true}),
	Modifier.cases.accessibilityElement.make({children: 'ignore'}),
	Modifier.cases.accessibilityLabel.make({label: readingOf('chapters')})
]

// The trailing figure or state word on a chapter row: compact page ratio while reading, New for fresh releases, else Unread or Read.
function rowValue(chapter: ChapterRow) {
	if (Predicate.isNotUndefined(chapter.progressShort)) return chapter.progressShort
	if (chapter.fresh) return STATUS.new
	return chapter.word
}

// A chapter: its cover, its title, quiet metadata, and unread/reading progress in the earthy accent; read chapters recede.
function chapterRow(screen: OpmScreen, theme: Theme, chapter: ChapterRow, options: {readonly pinned?: boolean} = {}) {
	const palette = iphonePalettes[theme.scheme]
	const accent = APP_TINTS.opm[theme.scheme]
	const pinned = options.pinned === true
	const size = pinned ? PINNED_COVER : COVER
	const meta = rowMeta(chapter, screen.section)
	const fallbackSubtitle = Predicate.isNotUndefined(chapter.progress) ? chapter.word : undefined
	const progressBar = Predicate.isNotUndefined(chapter.progressRatio)
		? system
				.Progress<never>()
				.prop('value', chapter.progressRatio)
				.prop('modifiers', [
					Modifier.cases.meterTrack.make({}),
					Modifier.cases.tint.make({tint: accent}),
					Modifier.cases.padding.make({top: Option.some(4)}),
					HIDDEN
				])
		: undefined
	const value = rowValue(chapter)
	const valueInk =
		Predicate.isNotUndefined(chapter.progressShort) || chapter.fresh
			? Modifier.cases.foregroundStyle.make({style: accent})
			: SECONDARY
	const trailing = system.Text<never>().prop('text', value).prop('modifiers', [MONO_VALUE, valueInk, ONE_LINE])
	return row<never>(system, theme, {
		action: trailing,
		color: chapter.muted ? palette.ink2 : undefined,
		figures: progressBar,
		headline: pinned,
		id: pinned ? `pinned:${chapter.data.id}` : chapter.data.id,
		label: pinned ? `${CONTINUE}, ${chapter.spoken}` : chapter.spoken,
		// Its cover, or the series' glyph on the shared tile in a frame of that size while it has none, so the row keeps its height whichever it draws. A cover that does not load asks for the chapter's art again.
		mark: pipe(
			Option.fromUndefinedOr(chapter.cover),
			Option.filter(src => String.isNonEmpty(src) && !HashSet.has(screen.failedArt, src)),
			Option.match({
				onNone: () =>
					system
						.Stack<never>()
						.prop('modifiers', [
							Modifier.cases.frame.make({height: Option.some(size.height), width: Option.some(size.width)}),
							Modifier.cases.opacity.make({value: chapter.muted ? 0.45 : 1}),
							HIDDEN
						])
						.children(
							LogoTile<never>(system, {
								scheme: theme.scheme,
								symbol: SERIES_GLYPHS[chapter.series],
								tint: iphonePalettes[theme.scheme].ink2
							})
						),
				onSome: src =>
					screen.coverFailed(
						thumbnail<never>(system, src, {
							...size,
							background: iphonePalettes[theme.scheme].tile,
							dim: chapter.muted,
							progress: true
						}),
						'error',
						chapter.identity,
						src
					)
			})
		),
		name: chapter.data.title,
		selects: chapter.data.id,
		subtitle: String.isNonEmpty(meta) ? meta : fallbackSubtitle
	})
}

// The covered list can only be seen during the edge swipe, and rebuilding the entire archive on every decoded page blocks the reader. It keeps the rows down to a screen past where the open chapter sits in the section's order, counted across the pinned row and the groups, so the list keeps its height, and so its scroll position, until the reader closes, even once the chapter moves up to be continued.
function coveredLength(screen: OpmScreen, rows: readonly ChapterRow[]) {
	const open = screen.reader?.id
	if (Predicate.isUndefined(open)) return rows.length
	return pipe(
		rows,
		Array.findFirstIndex(chapter => chapter.data.id === open),
		Option.getOrElse(Function.constant(0)),
		at => at + 20
	)
}

// What a column shows under whose account; nothing to resume until the account is read.
export function placeOf(screen: OpmScreen, shown: string) {
	return String.isEmpty(screen.owner) ? '' : `${screen.owner}:${shown}`
}

// OPM's sections in the rail's capsule, each saying how many new chapters it has.
export function chapterSections(screen: OpmScreen) {
	return sectionsOf(SECTIONS, {
		choose: screen.choose,
		line: id => ({figure: Option.none(), summary: newOf(screen.shelves, id)}),
		selected: screen.section
	})
}

// Placeholder chapter rows sized to the real cover-art row footprint so the list never jumps when chapters land.
export function chapterListPlaceholder(theme: Theme) {
	const tile = iphonePalettes[theme.scheme].tile
	const cover = system
		.Stack<never>()
		.prop('modifiers', [
			Modifier.cases.frame.make({height: Option.some(COVER.height), width: Option.some(COVER.width)}),
			Modifier.cases.background.make({
				cornerRadius: Option.some(6),
				shape: Option.some('roundedRectangle'),
				style: tile
			}),
			HIDDEN
		])
		.children(system.Spacer<never>().prop('minLength', 0))
	return system
		.List<never>()
		.key('chapters:loading')
		.prop('modifiers', [...listSurface({grouped: true, meterRows: false, selected: []}), ...PLACEHOLDER_MODIFIERS])
		.children(
			system
				.Group<never>()
				.prop('modifiers', [HIDDEN])
				.children(
					section<never>(
						system,
						'loading',
						'Earlier',
						Array.map(
							[
								{name: 'Chapter 214', subtitle: 'Placeholder title · Manga · Today', value: 'Unread'},
								{name: 'Chapter 213', subtitle: 'Placeholder chapter title · Manga · Yesterday', value: 'Unread'},
								{name: 'Chapter 154', subtitle: 'Webcomic · 3d ago', value: 'Unread'},
								{name: 'Chapter 212', subtitle: 'Placeholder · Manga · 2w ago', value: 'Read'},
								{name: 'Chapter 211', subtitle: 'Placeholder chapter · Manga · 3w ago', value: 'Read'},
								{name: 'Chapter 153', subtitle: 'Webcomic · 1mo ago', value: 'Read'},
								{name: 'Chapter 210', subtitle: 'Placeholder title · Manga · 1mo ago', value: 'Read'},
								{name: 'Chapter 209', subtitle: 'Placeholder · Manga · 2mo ago', value: 'Read'},
								{name: 'Chapter 208', subtitle: 'Placeholder chapter · Manga · 2mo ago', value: 'Read'},
								{name: 'Chapter 207', subtitle: 'Manga · 3mo ago', value: 'Read'}
							],
							(item, index) =>
								row<never>(system, theme, {
									action: system
										.Text<never>()
										.prop('text', item.value)
										.prop('modifiers', [MONO_VALUE, SECONDARY, ONE_LINE]),
									id: `placeholder:${index}`,
									mark: cover,
									name: item.name,
									role: 'fact',
									subtitle: item.subtitle
								})
						)
					)
				)
		)
}

// The section's chapters as Apple's native inset grouped list on pure black: the chapter to pick up pinned on top, then what is new under its count, then the rest.
export function chapterList(screen: OpmScreen, theme: Theme) {
	const shelf = screen.shelf
	const symbol = sectionOf(SECTIONS, screen.section).symbol
	return Option.match(shelf.found, {
		onNone: () => {
			if (screen.chapters.empty) return unavailable<never>(system, {symbol, title: NO_CHAPTERS})
			const pinned = Option.toArray(shelf.pinned)
			const shown = coveredLength(screen, screen.chapters.rows) - pinned.length
			const fresh = Array.take(shelf.fresh, shown)
			const earlier = Array.take(shelf.earlier, shown - fresh.length)
			return list<never>(system, {
				grouped: true,
				key: `chapters:${screen.section}`,
				rows: [
					...Array.map(pinned, chapter =>
						section<never>(system, 'pinned', CONTINUE, chapterRow(screen, theme, chapter, {pinned: true}))
					),
					Array.isReadonlyArrayNonEmpty(fresh) &&
						section<never>(
							system,
							'new',
							STATUS.new,
							Array.map(fresh, chapter => chapterRow(screen, theme, chapter)),
							{count: shelf.fresh.length}
						),
					Array.isReadonlyArrayNonEmpty(earlier) &&
						section<never>(
							system,
							'earlier',
							'Earlier',
							Array.map(earlier, chapter => chapterRow(screen, theme, chapter))
						)
				],
				selection: {id: Option.none(), select: screen.chapterChosen}
			})
		},
		onSome: found => {
			if (Array.isReadonlyArrayEmpty(found)) {
				return unavailable<never>(system, {symbol: STATE_SYMBOLS.search, title: noneFor('chapters', screen.query)})
			}
			const covered = Array.take(found, coveredLength(screen, found))
			return list<never>(system, {
				grouped: true,
				key: 'chapters:found',
				rows: Array.map(foundGroups(covered), group =>
					section<never>(
						system,
						group.key,
						group.label,
						Array.map(group.rows, chapter => chapterRow(screen, theme, chapter)),
						{count: group.rows.length}
					)
				),
				selection: {id: Option.none(), select: screen.chapterChosen}
			})
		}
	})
}
