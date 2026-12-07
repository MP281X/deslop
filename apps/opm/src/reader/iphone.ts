import type {Native} from '@effect/ui-native'

import {Array, Function, Option, String, pipe} from 'effect'

import {buttonStyle, font, foregroundStyle, frame, lineLimit} from '@expo/ui/swift-ui/modifiers'

import {system} from '@deslop/components/native/grouped'
import {NativeImage} from '@deslop/components/native/host'
import {NATIVE_STYLES} from '@deslop/components/native/theme'
import {toolbarControl} from '@deslop/components/native/toolbar-control'
import type {Scheme} from '@deslop/components/styles'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'

import type {OpmScreen} from '#app'

import {spreadFrame} from './screen.ts'

const FILL = frame({maxHeight: Infinity, maxWidth: Infinity})
const SECONDARY = foregroundStyle({style: 'secondary', type: 'hierarchical'})

function image(src: string) {
	return NativeImage<never>()
		.prop('source', [{uri: src}])
		.prop('pointerEvents', 'none')
}

type Pages = OpmScreen['turns'][number]['pages']

// A page lies in the pane alone, or in its half of a spread.
function placed(screen: OpmScreen, pages: Pages, side: Pages[number]['side']) {
	return {...spreadFrame(pages, screen.readerSize), single: undefined}[side]
}

// A hidden page still loads.
function wrapped(
	h: Native.H<never>,
	key: string,
	place: ReturnType<typeof placed>,
	options: {readonly hidden: boolean}
) {
	return h.view
		.key(key)
		.style({
			alignItems: 'center',
			bottom: 0,
			justifyContent: 'center',
			left: place?.left ?? 0,
			opacity: options.hidden ? 0 : 1,
			position: 'absolute',
			right: place === undefined ? 0 : undefined,
			top: 0,
			width: place?.width
		})
}

function unavailable(title: string) {
	return system
		.Unavailable<never>()
		.prop('title', title)
		.prop('systemImage', 'exclamationmark.triangle')
		.prop('modifiers', [FILL])
}

// The chapter's pages turned right to left by the system's own paging: the page follows the finger and settles or springs back. The pager never changes size, so the bars come and go over the page, which stays as it is.
function pager(h: Native.H<never>, screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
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
						screen.tapped(system.Group<never>().prop('modifiers', [{$type: 'onTapGesture'}]), 'globalEvent').children(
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
						)
					),
			// A slot for each turn: a page, or the two of a spread, with only the turns near the shown one holding art.
			Array.map(Array.reverse(screen.turns), turn =>
				system
					.Tab<never>()
					.key(turn.key)
					.prop('value', turn.key)
					.children(
						screen.tapped(system.Group<never>().prop('modifiers', [{$type: 'onTapGesture'}]), 'globalEvent').children(
							Array.isReadonlyArrayNonEmpty(turn.pages) &&
								system
									.RNHost<never>()
									.prop('modifiers', [
										{$type: 'frame', height: screen.readerSize.height, width: screen.readerSize.width}
									])
									.children(
										h.view.style({height: screen.readerSize.height, width: screen.readerSize.width}).children(
											// While any page of the turn decodes, the last spread drawn whole stays, and the new pages wait unseen behind it.
											Array.map(turn.held, page =>
												wrapped(h, `held:${page.index}`, placed(screen, turn.held, page.side), {hidden: false})
													.prop('accessibilityElementsHidden', true)
													.children(
														Option.match(page.file, {
															onNone: Function.constUndefined,
															onSome: file =>
																image(file)
																	.prop('resizeMode', 'contain')
																	.style({
																		height: placed(screen, turn.held, page.side)?.height ?? '100%',
																		width: '100%'
																	})
														})
													)
											),
											Array.map(turn.pages, page => {
												const place = placed(screen, turn.pages, page.side)
												const wrapper = wrapped(h, `${screen.renderer}:${page.index}:${page.src}`, place, {
													hidden: Array.isReadonlyArrayNonEmpty(turn.held)
												}).prop('accessibilityElementsHidden', !page.visible)
												// A page that did not download asks again by itself.
												if (page.failed || page.downloadFailed) {
													return wrapper.children(
														system
															.Host<never>()
															.style({height: '100%', width: '100%'})
															.children(unavailable(page.network ? 'This page needs the network' : 'Page unavailable'))
													)
												}
												return wrapper.children(
													Option.match(page.file, {
														onNone: Function.constUndefined,
														onSome: file => {
															const location = [page.index, page.src, screen.renderer, file] as const
															return screen
																.shape(screen.shape(image(file), 'error', ...location), 'load', ...location)
																.prop('accessible', page.visible)
																.prop('accessibilityLabel', `Page ${page.index + 1}`)
																.prop('resizeMode', 'contain')
																.style({height: place?.height ?? '100%', width: '100%'})
														}
													}),
													!page.nativeLoaded &&
														Array.isReadonlyArrayEmpty(turn.held) &&
														page.visible &&
														system
															.Host<never>()
															.key('progress')
															.style({height: '100%', position: 'absolute', width: '100%'})
															.prop('pointerEvents', 'none')
															.children(
																system
																	.Progress<never>()
																	.prop('modifiers', [
																		FILL,
																		{$type: 'accessibilityLabel', label: `Loading page ${page.index + 1}`}
																	])
															)
												)
											})
										)
									)
						)
					)
			)
		)
}

// The one state of the pane: a centred spinner, Apple's empty-state view with the one Retry, or the page.
function body(h: Native.H<never>, screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	if (reader.waiting) return system.Progress<never>().prop('modifiers', [FILL])
	if (reader.ready) {
		if (screen.readerSize.width <= 0) return system.Progress<never>().prop('modifiers', [FILL])
		return pager(h, screen, reader)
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

// The reader fills the screen: one Host that keeps its size and its safe area, the page in it, and the bars (Back, the chapter and where you are in it) over the page as a tap brings them.
export function Reader(
	h: Native.H<never>,
	screen: OpmScreen,
	reader: NonNullable<OpmScreen['reader']>,
	scheme: Scheme
) {
	const styles = NATIVE_STYLES[scheme]
	const shown = reader.ready && !reader.waiting && screen.readerSize.width > 0
	const place = pipe(
		Option.fromUndefinedOr(screen.reading),
		Option.flatMap(found => Option.map(Option.fromUndefinedOr(found.page), page => `${page} of ${found.count}`)),
		Option.getOrElse(Function.constant(''))
	)
	const subtitle = pipe([screen.offline ? SAVED_VIEW : '', place], Array.filter(String.isNonEmpty), Array.join(' · '))
	const line = screen.saveProblem ?? subtitle
	return screen.selection
		.back(h.view, 'accessibilityEscape')
		.key(reader.id)
		.style({...styles.pane, overflow: 'hidden'})
		.prop('accessibilityLabel', reader.title)
		.children(
			system
				.Host<never>()
				.key('reader')
				.style({height: '100%', width: '100%'})
				.prop('ignoreSafeArea', 'all')
				.children(
					system.Navigation<never>().children(
						system.Toolbar<never>().children(
							system
								.Group<never>()
								.prop('modifiers', [
									{$type: 'navigationTitle', title: reader.title},
									{$type: 'navigationBarTitleDisplayMode', displayMode: 'inline'},
									// The bars stay while there is no page to turn, so Back is always there.
									{$type: 'readerChrome', hidden: shown && !screen.bars}
								])
								.children(body(h, screen, reader)),
							system
								.Slot<never>()
								.prop('name', 'content')
								.children(
									system
										.Slot<never>()
										.key('back')
										.prop('name', 'item')
										.prop('extraProps', {placement: 'topBarLeading'})
										.children(
											toolbarControl<never>(
												system,
												{id: 'back', label: 'Back', symbol: 'chevron.left'},
												screen.choose,
												{neutral: true}
											)
										),
									line !== '' &&
										system
											.Slot<never>()
											.key('principal')
											.prop('name', 'item')
											.prop('extraProps', {placement: 'principal'})
											.children(
												system
													.Column<never>()
													.prop('spacing', 0)
													.children(
														system
															.Text<never>()
															.prop('text', reader.title)
															.prop('modifiers', [font({textStyle: 'headline'}), lineLimit(1)]),
														system
															.Text<never>()
															.prop('text', line)
															.prop('modifiers', [font({textStyle: 'caption'}), SECONDARY, lineLimit(1)])
													)
											)
								)
						)
					)
				)
		)
}
