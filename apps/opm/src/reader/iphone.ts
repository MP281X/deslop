import {Number, Array, Function, Option, Predicate, Struct} from 'effect'

import {Modifier} from '@deslop/components/native/modifiers'
import {unavailable} from '@deslop/components/native/states'
import {packageView, system} from '@deslop/components/native/swift-ui'
import {iphonePalettes} from '@deslop/components/tokens'

import type {OpmScreen} from '#app'

const FILL = Modifier.cases.frame.make({maxHeight: Option.some(Infinity), maxWidth: Option.some(Infinity)})

type Page = OpmScreen['turns'][number]['pages'][number]

// The system's spinner where a page will stand.
function waiting(label: string) {
	return system.Progress<never>().prop('modifiers', [FILL, Modifier.cases.accessibilityLabel.make({label})])
}

// The reader's own failure: what could not load, and the one Retry that asks again.
function failure(screen: OpmScreen, title: string) {
	return unavailable<never>(system, {retry: screen.retry, symbol: 'exclamationmark.triangle', title})
}

// One page of a slot. The pager frames it from the slot's own size, alone or at its side of the spread, so it carries no frame of its own.
function pageView(screen: OpmScreen, page: Page) {
	const key = `${screen.renderer}:${page.index}:${page.src}`
	const label = Modifier.cases.accessibilityLabel.make({label: `Page ${Number.increment(page.page)}`})
	// Download retries keep their slot while the other pages remain readable.
	if (page.failed || page.downloadFailed) {
		return (
			page.offline
				? unavailable<never>(system, {symbol: 'wifi.slash', title: 'This Page Needs the Network'})
				: unavailable<never>(system, {symbol: 'arrow.clockwise', title: `Retrying Page ${Number.increment(page.page)}`})
		)
			.prop('modifiers', [label])
			.key(key)
	}
	return Option.match(page.file, {
		onNone: () =>
			system
				.Progress<never>()
				.key(key)
				.prop('modifiers', [Modifier.cases.accessibilityLabel.make({label: 'Loading page'})]),
		onSome: file => {
			const location = [page.index, page.src, screen.renderer, file] as const
			return screen
				.shape(
					screen.shape(
						system.sourceImage<never>(file, [Modifier.cases.accessibilityHidden.make({hidden: !page.visible}), label], {
							progress: true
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
	aspects: readonly number[]
	keys: readonly string[]
	mounted: readonly string[]
	placed: number
	renderer: number
	selection: string
}>('ChapterPagerView', {topSettled: (node, payload: unknown, host) => host.fire(node, 'settled', payload)}, 'OpmReader')

// Only nearby turns cross the bridge, a child per page in reading order with its slot and shape; every other slot shows the system's spinner.
function pager(screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	const pages = Array.flatMap(screen.turns, turn => Array.map(turn.pages, page => ({page, slot: turn.key})))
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
				.prop('mounted', [...Array.map(pages, Struct.get('slot')), ...tail])
				// The edge fills its slot as a page alone does.
				.prop('aspects', [...Array.map(pages, entry => entry.page.aspect), ...Array.map(tail, Function.constant(0))])
				.prop('modifiers', [FILL, Modifier.cases.ignoreSafeArea.make({edges: Option.some('all')})]),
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
