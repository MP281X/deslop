import {Array, Function, Option, Predicate, Struct} from 'effect'

import {couldNotLoad, readingOf} from '@deslop/components/format'
import {Modifier} from '@deslop/components/native/modifiers'
import {unavailable} from '@deslop/components/native/states'
import {packageView, system} from '@deslop/components/native/swift-ui'
import {STATE_SYMBOLS, sectionOf} from '@deslop/components/sections'
import {APP_TINTS, iphonePalettes} from '@deslop/components/tokens'

import type {OpmScreen} from '#app'

import {LOADING_PAGE, PAGE_WORDS} from './screen.ts'

import {chapterTitle} from '#chapters/contract.ts'
import {SECTIONS, loadingChapter} from '#library/screen.ts'

const FILL = Modifier.cases.frame.make({maxHeight: Option.some(Infinity), maxWidth: Option.some(Infinity)})

type Page = OpmScreen['turns'][number]['pages'][number]

// The system's spinner where a page will stand, centred in the page's place so the page draws over it without a jump.
function waiting(label: string) {
	return system.Progress<never>().prop('modifiers', [FILL, Modifier.cases.accessibilityLabel.make({label})])
}

// One page of a slot. The pager frames it from the slot's own size, alone or at its side of the spread, so it carries no frame of its own.
function pageView(screen: OpmScreen, page: Page) {
	const key = `${screen.renderer}:${page.index}:${page.src}`
	const label = Modifier.cases.accessibilityLabel.make({label: PAGE_WORDS.page(page.page)})
	// Download retries keep their slot while the other pages remain readable.
	if (page.failed || page.downloadFailed) {
		return unavailable<never>(system, {
			modifiers: [label],
			...(page.offline
				? {symbol: STATE_SYMBOLS.offline, title: 'This page needs the network'}
				: {symbol: STATE_SYMBOLS.failed, title: PAGE_WORDS.retrying(page.page)})
		}).key(key)
	}
	return Option.match(page.file, {
		onNone: () => waiting(LOADING_PAGE).key(key),
		onSome: file => {
			const location = [page.index, page.src, screen.renderer, file] as const
			return screen
				.shape(
					screen.shape(
						system.sourceImage<never>(file, [Modifier.cases.accessibilityHidden.make({hidden: !page.visible}), label], {
							progress: true,
							scan: true
						}),
						'error',
						...location
					),
					'load',
					...location
				)
				.key(key)
		}
	})
}

const pagerView = packageView<{
	accent: string
	aspects: readonly number[]
	back: string
	keys: readonly string[]
	line: string
	mounted: readonly string[]
	page: number
	pageCount: number
	placed: number
	renderer: number
	selection: string
	title: string
}>(
	'ChapterPagerView',
	{
		topBack: (node, payload: unknown, host) => host.fire(node, 'back', payload),
		topScrub: (node, payload: unknown, host) => host.fire(node, 'scrub', payload),
		topSettled: (node, payload: unknown, host) => host.fire(node, 'settled', payload)
	},
	'OpmReader'
)

// Only nearby turns cross the bridge, a child per page in reading order with its slot and shape; every other slot shows the system's spinner. A tap in the middle of the page shows the chapter, its page, scrubber and Back over the pages for a moment, as they also show when the chapter opens; their Back goes back.
function pager(screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	const pages = Array.flatMap(screen.turns, turn => Array.map(turn.pages, page => ({page, slot: turn.key})))
	const edge: OpmScreen['edge'] = screen.edge
	const tail = Array.fromNullishOr(edge?.key)
	const scrub: OpmScreen['scrub'] = screen.scrub
	const base = pagerView<never>()
		// Native layout re-anchors the slot on fold or resize without rebuilding the pager or losing pinch/pan.
		.key(`pager:${screen.renderer}`)
		.prop('accent', APP_TINTS.opm.dark)
		.prop('title', reader.title)
		.prop('line', screen.saveProblem ?? screen.place)
		.prop('back', sectionOf(SECTIONS, screen.section).label)
		.prop('page', scrub?.page ?? 0)
		.prop('pageCount', scrub?.count ?? 0)
	const view = Predicate.isUndefined(scrub) ? base : screen.scrubbed(base, 'scrub', scrub.start)
	return screen
		.turned(
			screen.selection
				.back(view, 'back')
				.prop('renderer', screen.renderer)
				.prop('selection', reader.selection)
				.prop('placed', reader.placed)
				.prop('keys', [...Array.map(screen.turns, Struct.get('key')), ...tail])
				.prop('mounted', [...Array.map(pages, Struct.get('slot')), ...tail])
				// The edge fills its slot as a page alone does.
				.prop('aspects', [...Array.map(pages, entry => entry.page.aspect), ...Array.map(tail, Function.constant(0))])
				.prop('modifiers', [FILL]),
			'settled'
		)
		.children(
			Array.map(pages, entry => pageView(screen, entry.page)),
			Predicate.isNotUndefined(edge) &&
				system
					.Group<never>()
					.key('edge')
					.children(
						edge.failed
							? unavailable<never>(system, {
									symbol: STATE_SYMBOLS.failed,
									title: couldNotLoad(chapterTitle(edge.number))
								})
							: waiting(loadingChapter(edge.number))
					)
		)
}

// The one state of the pane: the system's spinner where the page will stand, Apple's empty-state view, or the pages.
function body(screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	if (reader.waiting || (reader.ready && screen.readerSize.width <= 0)) return waiting(readingOf(reader.title))
	if (reader.ready) return pager(screen, reader)
	return unavailable<never>(system, {symbol: STATE_SYMBOLS.failed, title: couldNotLoad(reader.title)})
}

// The reader owns a pure #000 chrome-free reading canvas regardless of appearance: the rail disappears cleanly while reading and the system's edge swipe goes back.
export function Reader(screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	return screen.readerBack(
		system
			.Group<never>()
			.prop('modifiers', [
				Modifier.cases.readerChrome.make({hidden: true}),
				// oxlint-disable-next-line @deslop/lint/native-first -- manga reader stays on pure #000 canvas in both appearances
				Modifier.cases.background.make({style: iphonePalettes.dark.canvas}),
				// oxlint-disable-next-line @deslop/lint/native-first -- manga reader controls stay legible on pure #000 canvas
				Modifier.cases.tint.make({tint: iphonePalettes.dark.ink2}),
				// oxlint-disable-next-line @deslop/lint/native-first -- manga reader foreground stays white on pure #000 canvas
				Modifier.cases.foregroundStyle.make({style: iphonePalettes.dark.ink})
			])
			.children(body(screen, reader)),
		'globalEvent'
	)
}
