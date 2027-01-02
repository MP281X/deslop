import {Array, Function, Number, Option, Predicate, Schema, Struct} from 'effect'

import {couldNotLoad, readingOf} from '@deslop/components/format'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {problemAct, unavailable} from '@deslop/components/native/states'
import {packageView, system} from '@deslop/components/native/swift-ui'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {iphonePalettes} from '@deslop/components/tokens'

import type {OpmScreen} from '#app.ts'

import {LOADING_PAGE, PAGE_WORDS} from './screen.ts'

import {chapterTitle} from '#chapters/contract.ts'
import {pageLine} from '#chapters/shared.ts'
import {pageAspect} from '#downloads/screen.ts'
import {loadingChapter} from '#library/screen.ts'
import {PageImage, PagerSelection} from '#navigation/screen.ts'

const FILL = Modifier.cases.frame.make({maxHeight: Option.some(Infinity), maxWidth: Option.some(Infinity)})

type Page = OpmScreen['turns'][number]['pages'][number]

// What a native picture reports once it loads: the size of its source.
class Loaded extends Schema.Class<Loaded, {readonly brand: unique symbol}>('opm/Loaded')({
	source: Schema.Struct({height: Schema.Finite, width: Schema.Finite})
}) {}

// The system's spinner where a page will stand, centred in the page's place so the page draws over it without a jump.
function waiting(label: string) {
	return system.Progress<never>().prop('modifiers', [FILL, Modifier.cases.accessibilityLabel.make({label})])
}

// One page of a slot. The pager frames it from the slot's own size, alone or at its side of the spread, so it carries no frame of its own.
function pageView(screen: OpmScreen, page: Page) {
	const key = `${screen.renderer}:${page.index}:${page.src}`
	const label = Modifier.cases.accessibilityLabel.make({
		label: `${screen.reader?.title ?? ''}, ${pageLine(Number.increment(page.page), page.count)}`
	})
	if (page.gone) {
		return system
			.Image<never>()
			.key(key)
			.prop('systemName', STATE_SYMBOLS.picture)
			.prop('modifiers', [
				Modifier.cases.font.make({textStyle: Option.some('title')}),
				SECONDARY,
				FILL,
				Modifier.cases.accessibilityLabel.make({label: PAGE_WORDS.gone(page.page)})
			])
	}
	if (page.missing) {
		return unavailable<never>(system, {
			retry: screen.retry,
			symbol: STATE_SYMBOLS.picture,
			title: couldNotLoad(PAGE_WORDS.lost(page.page))
		}).key(key)
	}
	return Option.match(page.file, {
		onNone: () => waiting(LOADING_PAGE).key(key),
		onSome: file => {
			const location = {index: page.index, renderer: screen.renderer, src: page.src, uri: Option.some(file)}
			return screen
				.pictured(
					screen.pictured(
						system
							.Page<never>()
							.prop('url', file)
							.prop('modifiers', [Modifier.cases.accessibilityHidden.make({hidden: !page.visible}), label]),
						'error',
						() => Option.some(PageImage.make({...location, aspect: 0}))
					),
					'load',
					payload =>
						Option.map(Schema.decodeUnknownOption(Loaded)(payload), found =>
							PageImage.make({...location, aspect: pageAspect(found.source.width, found.source.height)})
						)
				)
				.key(key)
		}
	})
}

const pagerView = packageView<{
	aspects: readonly number[]
	held: boolean
	keys: readonly string[]
	mounted: readonly string[]
	page: number
	placed: number
	renderer: number
	selection: string
}>('ChapterPagerView', ['settled'], 'OpmReader')

// Only nearby turns cross the bridge, a child per page in reading order with its slot and shape; every other slot shows the system's spinner.
function pager(screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	const pages = Array.flatMap(screen.turns, turn => Array.map(turn.pages, page => ({page, slot: turn.key})))
	const edge: OpmScreen['edge'] = screen.edge
	const tail = Array.fromNullishOr(edge?.key)
	const base = pagerView<never>()
		// Native layout re-anchors the slot on fold or resize without rebuilding the pager or losing pinch/pan.
		.key(`pager:${screen.renderer}`)
	return screen
		.turned(
			base
				.prop('renderer', screen.renderer)
				.prop('selection', reader.selection)
				.prop('page', reader.page)
				.prop('placed', reader.placed)
				.prop('held', reader.held)
				.prop('keys', [...Array.map(screen.turns, Struct.get('key')), ...tail])
				.prop('mounted', [...Array.map(pages, Struct.get('slot')), ...tail])
				// The edge fills its slot as a page alone does.
				.prop('aspects', [...Array.map(pages, entry => entry.page.aspect), ...Array.map(tail, Function.constant(0))])
				.prop('modifiers', [FILL]),
			'settled',
			Schema.decodeUnknownOption(PagerSelection)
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
	if (Predicate.isNotUndefined(screen.readerProblem)) {
		return unavailable<never>(system, {
			...problemAct(screen.readerProblem, screen.retry),
			cause: screen.readerProblem.cause,
			symbol: STATE_SYMBOLS.failed,
			title: screen.readerProblem.title
		})
	}
	return reader.ready ? pager(screen, reader) : waiting(readingOf(reader.title))
}

// The reader owns a pure #000 chrome-free reading canvas regardless of appearance: the rail disappears cleanly while reading and the system's edge swipe goes back.
export function Reader(screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	return screen.readerLeft(
		system
			.Group<never>()
			.prop('modifiers', [
				// A chapter that did not come keeps the system's own way back in sight.
				Modifier.cases.readerChrome.make({hidden: Predicate.isUndefined(screen.readerProblem)}),
				// oxlint-disable-next-line repository/native-first -- manga reader stays on pure #000 canvas in both appearances
				Modifier.cases.background.make({style: iphonePalettes.dark.canvas}),
				// oxlint-disable-next-line repository/native-first -- manga reader controls stay legible on pure #000 canvas
				Modifier.cases.tint.make({tint: iphonePalettes.dark.ink2}),
				// oxlint-disable-next-line repository/native-first -- manga reader foreground stays white on pure #000 canvas
				Modifier.cases.foregroundStyle.make({style: iphonePalettes.dark.ink})
			])
			.children(body(screen, reader)),
		'globalEvent',
		// The reader's chrome names its own swipe back.
		payload => Option.liftPredicate(payload, Predicate.hasProperty('readerBack'))
	)
}
