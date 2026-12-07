import {Array, Function, Option} from 'effect'

import {buttonStyle, font, frame} from '@expo/ui/swift-ui/modifiers'

import {system} from '@deslop/components/native/grouped'

import type {OpmScreen} from '#app'

import {spreadFrame} from './screen.ts'

const FILL = frame({maxHeight: Infinity, maxWidth: Infinity})

type Pages = OpmScreen['turns'][number]['pages']

// A page fills the pane alone, or its half of a spread: its frame, and how far its centre lies from the pane's.
function placed(screen: OpmScreen, pages: Pages, side: Pages[number]['side']) {
	const place = {...spreadFrame(pages, screen.readerSize), single: undefined}[side]
	if (place === undefined) return [frame({height: screen.readerSize.height, width: screen.readerSize.width})]
	return [
		frame({height: place.height, width: place.width}),
		{$type: 'offset', x: place.left + place.width / 2 - screen.readerSize.width / 2, y: 0}
	]
}

function unavailable(title: string) {
	return system
		.Unavailable<never>()
		.prop('title', title)
		.prop('systemImage', 'exclamationmark.triangle')
		.prop('modifiers', [FILL])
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
					{$type: 'tabViewStyle', indexDisplayMode: 'never', type: 'page'},
					{$type: 'ignoreSafeArea', edges: 'all', regions: 'container'},
					{$type: 'pagesIgnoreSafeArea'}
				]),
			'selectionChange'
		)
		.children(
			// The pages read right to left: until the next chapter's pages arrive, its place lies at the left end.
			screen.edge !== undefined &&
				system
					.Tab<never>()
					.key(screen.edge.key)
					.prop('value', screen.edge.key)
					.children(
						screen.edge.failed
							? unavailable(`Chapter ${screen.edge.number} unavailable`)
							: system
									.Column<never>()
									.prop('spacing', 12)
									.prop('modifiers', [FILL])
									.children(
										system.Progress<never>(),
										system
											.Text<never>()
											.prop('text', `Chapter ${screen.edge.number}`)
											.prop('modifiers', [font({textStyle: 'headline'})])
									)
					),
			// A slot for each turn: a page, or the two of a spread, with only the turns near the shown one holding art.
			Array.map(Array.reverse(screen.turns), turn =>
				system
					.Tab<never>()
					.key(turn.key)
					.prop('value', turn.key)
					.children(
						Array.isReadonlyArrayNonEmpty(turn.pages) &&
							system
								.Overlay<never>()
								.prop('modifiers', [frame({height: screen.readerSize.height, width: screen.readerSize.width})])
								.children(
									// While any page of the turn decodes, the last spread drawn whole stays, and the new pages wait unseen behind it; a hidden page still loads.
									Array.map(turn.held, page =>
										Option.match(page.file, {
											onNone: Function.constUndefined,
											onSome: file =>
												system
													.sourceImage<never>(file, [
														...placed(screen, turn.held, page.side),
														{$type: 'accessibilityHidden', hidden: true}
													])
													.key(`held:${page.index}`)
										})
									),
									Array.map(turn.pages, page => {
										const key = `${screen.renderer}:${page.index}:${page.src}`
										const place = placed(screen, turn.pages, page.side)
										// A page that did not download asks again by itself.
										if (page.failed || page.downloadFailed) {
											return unavailable(page.network ? 'This page needs the network' : 'Page unavailable')
												.key(key)
												.prop('modifiers', place)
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
																{$type: 'opacity', value: Array.isReadonlyArrayNonEmpty(turn.held) ? 0 : 1},
																{$type: 'accessibilityHidden', hidden: !page.visible},
																{$type: 'accessibilityLabel', label: `Page ${page.index + 1}`}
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
									Array.some(
										turn.pages,
										page => !page.nativeLoaded && page.visible && !page.failed && !page.downloadFailed
									) &&
										Array.isReadonlyArrayEmpty(turn.held) &&
										system
											.Progress<never>()
											.key('progress')
											.prop('modifiers', [{$type: 'accessibilityLabel', label: 'Loading page'}])
								)
					)
			)
		)
}

// The one state of the pane: a centred spinner, Apple's empty-state view with the one Retry, or the page.
function body(screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	if (reader.waiting) return system.Progress<never>().prop('modifiers', [FILL])
	if (reader.ready) {
		if (screen.readerSize.width <= 0) return system.Progress<never>().prop('modifiers', [FILL])
		return pager(screen, reader)
	}
	return unavailable('Chapter unavailable').children(
		system
			.Slot<never>()
			.prop('name', 'actions')
			.children(
				screen.retry(
					system
						.Button<never>()
						.prop('label', 'Retry')
						.prop('modifiers', [buttonStyle('bordered')]),
					'buttonPress'
				)
			)
	)
}

// The reader fills the screen: the page, and the system's own Back in the Duo's sidebar. It is the navigation stack's top page, so the system's edge swipe goes back.
export function Reader(screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	// A tap never brings a bar over the page: only the sidebar's controls sit above it.
	return screen.readerBack(
		system
			.Group<never>()
			.prop('modifiers', [{$type: 'readerChrome', hidden: false}])
			.children(body(screen, reader)),
		'globalEvent'
	)
}
