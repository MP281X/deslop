import {Number, Array, Option, Predicate, Struct} from 'effect'

import {Modifier} from '@deslop/components/native/modifiers'
import {unavailable} from '@deslop/components/native/states'
import {packageView, system} from '@deslop/components/native/swift-ui'
import {iphonePalettes} from '@deslop/components/tokens'

import type {OpmScreen} from '#app'

import {spreadFrame} from './screen.ts'

const FILL = Modifier.cases.frame.make({maxHeight: Option.some(Infinity), maxWidth: Option.some(Infinity)})

type Turn = OpmScreen['turns'][number]
type Pages = Turn['pages']

// A page fills the pane alone, or its half of a spread: its frame, and how far its centre lies from the pane's.
function placed(screen: OpmScreen, pages: Pages, side: Pages[number]['side']) {
	const place = {...spreadFrame(pages, screen.readerSize), single: undefined}[side]
	if (Predicate.isUndefined(place)) return [FILL]
	return [
		Modifier.cases.frame.make({height: Option.some(place.height), width: Option.some(place.width)}),
		Modifier.cases.offset.make({x: place.left + place.width / 2 - screen.readerSize.width / 2, y: 0})
	]
}

// The system's spinner where a page will stand.
function waiting(label: string) {
	return system.Progress<never>().prop('modifiers', [FILL, Modifier.cases.accessibilityLabel.make({label})])
}

// The reader's own failure: what could not load, and the one Retry that asks again.
function failure(screen: OpmScreen, title: string) {
	return unavailable<never>(system, {retry: screen.retry, symbol: 'exclamationmark.triangle', title})
}

// One slot of the pager: a page, or the two of a spread.
function turnView(screen: OpmScreen, turn: Turn) {
	return system
		.Overlay<never>()
		.prop('modifiers', [
			turn.pages.length > 1
				? Modifier.cases.frame.make({
						height: Option.some(screen.readerSize.height),
						width: Option.some(screen.readerSize.width)
					})
				: FILL
		])
		.children(
			Array.map(turn.pages, page => {
				const key = `${screen.renderer}:${page.index}:${page.src}`
				const place = placed(screen, turn.pages, page.side)
				// Download retries keep their slot while the other pages remain readable.
				if (page.failed || page.downloadFailed) {
					return (
						page.offline
							? unavailable<never>(system, {symbol: 'wifi.slash', title: 'This Page Needs the Network'})
							: unavailable<never>(system, {
									symbol: 'arrow.clockwise',
									title: `Retrying Page ${Number.increment(page.page)}`
								})
					)
						.prop('modifiers', [
							...place,
							Modifier.cases.accessibilityLabel.make({label: `Page ${Number.increment(page.page)}`})
						])
						.key(key)
				}
				return Option.match(page.file, {
					onNone: () =>
						system
							.Progress<never>()
							.key(key)
							.prop('modifiers', [...place, Modifier.cases.accessibilityLabel.make({label: 'Loading page'})]),
					onSome: file => {
						const location = [page.index, page.src, screen.renderer, file] as const
						return screen
							.shape(
								screen.shape(
									system.sourceImage<never>(
										file,
										[
											...place,
											Modifier.cases.accessibilityHidden.make({hidden: !page.visible}),
											Modifier.cases.accessibilityLabel.make({label: `Page ${Number.increment(page.page)}`})
										],
										{progress: true}
									),
									'error',
									...location
								),
								'load',
								...location
							)
							.key(key)
					}
				})
			})
		)
}

const pagerView = packageView<{
	keys: readonly string[]
	mounted: readonly string[]
	placed: number
	renderer: number
	selection: string
}>('ChapterPagerView', {topSettled: (node, payload: unknown, host) => host.fire(node, 'settled', payload)}, 'OpmReader')

// Only nearby turns cross the bridge.
function pager(screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	const turns = Array.filter(screen.turns, turn => Array.isReadonlyArrayNonEmpty(turn.pages))
	const edge: OpmScreen['edge'] = screen.edge
	const tail = Array.fromNullishOr(edge?.key)
	return screen
		.turned(
			pagerView<never>()
				// A rotation can change every slot's width without changing any ID. Re-anchor the native scroll view at the selected page, keeping the decoded files and progress.
				.key(`pager:${screen.renderer}:${screen.readerSize.width}`)
				.prop('renderer', screen.renderer)
				.prop('selection', reader.selection)
				.prop('placed', reader.placed)
				.prop('keys', [...Array.map(screen.turns, Struct.get('key')), ...tail])
				.prop('mounted', [...Array.map(turns, Struct.get('key')), ...tail])
				.prop('modifiers', [FILL, Modifier.cases.ignoreSafeArea.make({edges: Option.some('all')})]),
			'settled'
		)
		.children(
			Array.map(turns, turn => turnView(screen, turn).key(turn.key)),
			Predicate.isNotUndefined(edge) &&
				system
					.Group<never>()
					.key('edge')
					.children(
						edge.failed
							? failure(screen, `Couldn’t Load Chapter ${edge.number}`)
							: waiting(`Loading chapter ${edge.number}`)
					)
		)
}

// The one state of the pane: the system's spinner where the page will stand, Apple's empty-state view with the one Retry, or the pages.
function body(screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	if (reader.waiting || (reader.ready && screen.readerSize.width <= 0)) return waiting(`Loading ${reader.title}`)
	if (reader.ready) return pager(screen, reader)
	return failure(screen, `Couldn’t Load ${reader.title}`)
}

// The reader fills the screen edge to edge with no bars: the system's edge swipe goes back.
export function Reader(screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	return screen.readerBack(
		system
			.Group<never>()
			.prop('modifiers', [
				Modifier.cases.readerChrome.make({hidden: true}),
				Modifier.cases.ignoreSafeArea.make({edges: Option.some('all')}),
				// oxlint-disable-next-line @deslop/lint/app-styles -- Manga pages are white, so the reader's surround is always white.
				Modifier.cases.background.make({style: '#ffffff'}),
				// On that white, the spinners and messages take the light scheme's inks; dark mode's would vanish into it.
				Modifier.cases.tint.make({tint: iphonePalettes.light.ink2}),
				Modifier.cases.foregroundStyle.make({style: iphonePalettes.light.ink})
			])
			.children(body(screen, reader)),
		'globalEvent'
	)
}
