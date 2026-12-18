import {Array, Function, HashSet, Option, Predicate, String, pipe} from 'effect'

import {STATUS, noneFor} from '@deslop/components/format'
import {Modifier} from '@deslop/components/native/modifiers'
import {list, row, section} from '@deslop/components/native/pane'
import {sectionsOf} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile, thumbnail} from '@deslop/components/native/tile'
import {sectionOf} from '@deslop/components/sections'
import {iphonePalettes} from '@deslop/components/tokens'

import type {OpmScreen} from '#app'

import {NO_CHAPTERS, SECTIONS, SERIES_GLYPHS, newOf} from './screen.ts'
import type {ChapterRow} from './screen.ts'

// A chapter's cover in its row, large enough to tell chapters apart at a glance.
const COVER = {height: 48, width: 34}

const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})

// A chapter: its cover, its title, then its line led by its state word, as `New · Manga · 6 Dec` or `Page 7 of 15 · Manga`; `lead` puts the pinned row's word first. The word New is in the ink, every other line quiet; a read chapter recedes, its cover dimmed.
function chapterRow(screen: OpmScreen, theme: Theme, chapter: ChapterRow, lead = Option.none<string>()) {
	const palette = iphonePalettes[theme.scheme]
	return row<never>(system, theme, {
		color: chapter.muted ? palette.ink2 : undefined,
		id: Option.isSome(lead) ? `pinned:${chapter.data.id}` : chapter.data.id,
		label: Option.match(lead, {onNone: () => chapter.spoken, onSome: word => `${word}, ${chapter.spoken}`}),
		// Its cover, or the series' glyph on the shared tile in a frame of that size while it has none, so the row keeps its height whichever it draws. A cover that does not load asks for the chapter's art again.
		mark: pipe(
			Option.fromUndefinedOr(chapter.cover),
			Option.filter(src => String.isNonEmpty(src) && !HashSet.has(screen.failedArt, src)),
			Option.match({
				onNone: () =>
					system
						.Stack<never>()
						.prop('modifiers', [
							Modifier.cases.frame.make({height: Option.some(COVER.height), width: Option.some(COVER.width)}),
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
							...COVER,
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
		subtitle: Option.match(lead, {onNone: () => chapter.word, onSome: word => `${word} · ${chapter.word}`}),
		subtitleColor: chapter.fresh ? palette.new : undefined,
		subtitleDetail: Array.join(['', ...chapter.facts], ' · ')
	})
}

// The covered list can only be seen during the edge swipe, and rebuilding the entire archive on every decoded page blocks the reader. It keeps the rows down to a screen past the chapter open, so the list's scroll position survives until the reader closes.
function coveredRows(screen: OpmScreen, rows: readonly ChapterRow[]) {
	const open = screen.reader?.id
	if (Predicate.isUndefined(open)) return rows
	return pipe(
		rows,
		Array.findFirstIndex(chapter => chapter.data.id === open),
		Option.getOrElse(Function.constant(0)),
		at => Array.take(rows, at + 20)
	)
}

// What a column shows under whose account; nothing to resume until the account is read.
export function placeOf(screen: OpmScreen, shown: string) {
	return String.isEmpty(screen.owner) ? '' : `${screen.owner}:${shown}`
}

// OPM's sections in the bar's menu, each saying how many new chapters it has.
export function chapterSections(screen: OpmScreen) {
	return sectionsOf(SECTIONS, {
		choose: screen.choose,
		line: id => ({figure: Option.none(), summary: newOf(screen.shelves, id)}),
		selected: screen.section
	})
}

// A group's rows, kept to a screen past the chapter open while the reader covers them.
function shownRows(screen: OpmScreen, theme: Theme, chapters: readonly ChapterRow[]) {
	return Array.map(coveredRows(screen, chapters), chapter => chapterRow(screen, theme, chapter))
}

// The section's chapters as one plain list: the chapter to pick up pinned on top, then what is new under its count, then the rest; the bar's search lists what it found across both series instead.
export function chapterList(screen: OpmScreen, theme: Theme) {
	const shelf = screen.shelf
	const symbol = sectionOf(SECTIONS, screen.section).symbol
	return Option.match(shelf.found, {
		onNone: () => {
			if (screen.chapters.empty) return unavailable<never>(system, {symbol, title: NO_CHAPTERS})
			return list<never>(system, {
				key: `chapters:${screen.section}`,
				rows: [
					...Option.toArray(
						Option.map(shelf.pinned, pinned =>
							section<never>(system, 'pinned', '', chapterRow(screen, theme, pinned.row, Option.some(pinned.lead)))
						)
					),
					Array.isReadonlyArrayNonEmpty(shelf.fresh) &&
						section<never>(system, 'new', STATUS.new, shownRows(screen, theme, shelf.fresh), {
							count: shelf.fresh.length
						}),
					Array.isReadonlyArrayNonEmpty(shelf.earlier) &&
						section<never>(system, 'earlier', 'Earlier', shownRows(screen, theme, shelf.earlier))
				],
				selection: {id: Option.none(), select: screen.chapterChosen}
			})
		},
		onSome: found => {
			if (Array.isReadonlyArrayEmpty(found)) {
				return unavailable<never>(system, {symbol: 'magnifyingglass', title: noneFor('chapters', screen.query)})
			}
			return list<never>(system, {
				key: 'chapters:found',
				rows: Array.map(found, chapter => chapterRow(screen, theme, chapter)),
				selection: {id: Option.none(), select: screen.chapterChosen}
			})
		}
	})
}
