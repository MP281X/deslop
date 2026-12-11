import {Array, Function, Option} from 'effect'

import {Modifier} from '@deslop/components/native/modifiers'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'

import type {OpmScreen} from '#app'

import {spreadFrame} from './screen.ts'

const FILL = Modifier.cases.frame.make({maxHeight: Option.some(Infinity), maxWidth: Option.some(Infinity)})
const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})

type Turn = OpmScreen['turns'][number]
type Pages = Turn['pages']

// A page fills the pane alone, or its half of a spread: its frame, and how far its centre lies from the pane's.
function placed(screen: OpmScreen, pages: Pages, side: Pages[number]['side']) {
	const place = {...spreadFrame(pages, screen.readerSize), single: undefined}[side]
	if (place === undefined) return [FILL]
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
function turnView(screen: OpmScreen, turn: Turn, slot: {readonly at: number; readonly shown: boolean}) {
	const whole = Array.every(turn.pages, page => page.nativeLoaded)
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
			// While any page of the turn decodes, the last spread drawn whole stays, and the new pages wait unseen behind it; a hidden page still loads.
			Array.map(turn.held, page =>
				Option.match(page.file, {
					onNone: Function.constUndefined,
					onSome: file =>
						system.sourceImage<never>(file, [...placed(screen, turn.held, page.side), HIDDEN]).key(`held:${page.index}`)
				})
			),
			Array.map(turn.pages, page => {
				const key = `${screen.renderer}:${page.index}:${page.src}`
				const place = placed(screen, turn.pages, page.side)
				// A page that failed waits in its place while its download asks again by itself; only offline, with no copy on the phone, does it say why.
				if (page.failed || page.downloadFailed) {
					return (
						page.offline
							? unavailable<never>(system, {symbol: 'wifi.slash', title: 'This Page Needs the Network'})
							: system.Progress<never>()
					)
						.prop('modifiers', [...place, Modifier.cases.accessibilityLabel.make({label: `Page ${page.index + 1}`})])
						.key(key)
				}
				return Option.match(page.file, {
					onNone: Function.constUndefined,
					onSome: file => {
						const location = [page.index, page.src, screen.renderer, file] as const
						return screen
							.shape(
								screen.shape(
									system.sourceImage<never>(file, [
										...place,
										Modifier.cases.opacity.make({value: Array.isReadonlyArrayNonEmpty(turn.held) ? 0 : 1}),
										Modifier.cases.accessibilityHidden.make({hidden: !page.visible}),
										Modifier.cases.accessibilityLabel.make({label: `Page ${page.index + 1}`})
									]),
									'error',
									...location
								),
								'load',
								...location
							)
							.key(key)
					}
				})
			}),
			Array.some(turn.pages, page => !page.nativeLoaded && page.visible && !page.failed && !page.downloadFailed) &&
				Array.isReadonlyArrayEmpty(turn.held) &&
				waiting('Loading page').key('progress'),
			// The turns on either side of the one shown, drawn unseen under it once it is whole, so their pictures are already decoded at their size when the finger brings them in.
			slot.shown &&
				whole &&
				Array.flatMap([slot.at + 1, slot.at - 1], index =>
					Array.flatMap(screen.turns[index]?.pages ?? [], page =>
						Option.toArray(
							Option.map(page.file, file =>
								system
									.sourceImage<never>(file, [
										...placed(screen, screen.turns[index]?.pages ?? [], page.side),
										Modifier.cases.opacity.make({value: 0}),
										HIDDEN
									])
									.key(`warm:${screen.renderer}:${page.index}`)
							)
						)
					)
				)
		)
}

// The chapter's pages turned right to left by the system's own paging: the page follows the finger and settles or springs back.
function pager(screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	return screen
		.turned(
			system
				.Tabs<never>()
				.key(`pager:${reader.placed}`)
				.prop('selection', reader.selection)
				.prop('modifiers', [
					Modifier.cases.tabViewStyle.make({indexDisplayMode: 'never', type: 'page'}),
					Modifier.cases.ignoreSafeArea.make({edges: Option.some('all')}),
					Modifier.cases.pagesIgnoreSafeArea.make({})
				]),
			'selectionChange'
		)
		.children(
			// The pages read right to left: until the next chapter's pages arrive, its place lies at the left end, named, with the same Retry as the chapter's own when it failed.
			screen.edge !== undefined &&
				system
					.Tab<never>()
					.key(screen.edge.key)
					.prop('value', screen.edge.key)
					.children(
						screen.edge.failed
							? failure(screen, `Couldn’t Load Chapter ${screen.edge.number}`)
							: system
									.Column<never>()
									.prop('spacing', 12)
									.prop('modifiers', [FILL])
									.children(
										system.Progress<never>(),
										system
											.Text<never>()
											.prop('text', `Chapter ${screen.edge.number}`)
											.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('headline')})])
									)
					),
			// A slot for each turn, with only the turns near the shown one holding art.
			Array.map(Array.reverse(Array.map(screen.turns, (turn, at) => ({at, turn}))), slot =>
				system
					.Tab<never>()
					.key(slot.turn.key)
					.prop('value', slot.turn.key)
					.children(
						Array.isReadonlyArrayNonEmpty(slot.turn.pages) &&
							turnView(screen, slot.turn, {at: slot.at, shown: slot.turn.key === reader.selection})
					)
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
				Modifier.cases.ignoreSafeArea.make({edges: Option.some('all')})
			])
			.children(body(screen, reader)),
		'globalEvent'
	)
}
