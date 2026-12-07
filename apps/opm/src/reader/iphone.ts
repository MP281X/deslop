import type {Native} from '@effect/ui-native'

import {Array, Function, Option} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}

import {expoUi} from '@deslop/components/native/expo-ui'
import {NativeImage} from '@deslop/components/native/host'
import {unavailable} from '@deslop/components/native/navigation'
import {systemText} from '@deslop/components/native/recycled'
import {NATIVE_STYLES} from '@deslop/components/native/theme'
import type {Scheme} from '@deslop/components/styles'

import type {OpmScreen} from '#app'

import {spreadFrame} from './screen.ts'

export const system = expoUi(expoUiPackage.version)

// A spinner or a note alone in a pane sits in its middle, not its corner.
export function centered(child: Native.NoTextInput<never>) {
	return system
		.Column<never>()
		.prop('modifiers', [{$type: 'frame', maxHeight: 10_000, maxWidth: 10_000}])
		.children(child)
}

export function image(src: string) {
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

// The chapter's pages turned right to left by the system's own paging: the page follows the finger and settles or springs back.
export function Reader(
	h: Native.H<never>,
	screen: OpmScreen,
	reader: NonNullable<OpmScreen['reader']>,
	scheme: Scheme
) {
	const styles = NATIVE_STYLES[scheme]

	return screen.selection
		.back(h.view, 'accessibilityEscape')
		.key(reader.id)
		.style({...styles.pane, overflow: 'hidden'})
		.prop('accessibilityLabel', reader.title)
		.children(
			!reader.ready &&
				system
					.Host<never>()
					.style({height: '100%', width: '100%'})
					.children(
						// A tap shows the bars, with Back among them, as over a page.
						screen
							.tapped(
								system
									.Group<never>()
									.prop('modifiers', [{$type: 'frame', maxHeight: 10_000, maxWidth: 10_000}, {$type: 'onTapGesture'}]),
								'globalEvent'
							)
							.children(
								reader.waiting
									? (!screen.hideInitialPlaceholder || screen.interactiveChapter) &&
											centered(
												system
													.Progress<never>()
													.prop('modifiers', [{$type: 'accessibilityLabel', label: 'Loading chapter'}])
											)
									: unavailable(
											system,
											'Chapter unavailable',
											Option.some({label: 'Retry', press: (el, event) => screen.retryChapter(el, event, false)}),
											'exclamationmark.triangle'
										)
							)
					),
			reader.ready &&
				screen.readerSize.width > 0 &&
				system
					.Host<never>()
					.key(`pager:${reader.placed}`)
					.style({height: '100%', width: '100%'})
					.prop('ignoreSafeArea', 'all')
					.prop('layoutDirection', 'rightToLeft')
					.children(
						screen
							.turned(
								system
									.Tabs<never>()
									.prop('selection', reader.selection)
									.prop('modifiers', [
										{$type: 'tabViewStyle', indexDisplayMode: 'never', type: 'page'},
										{$type: 'ignoreSafeArea', edges: 'all', regions: 'container'},
										{$type: 'pagesIgnoreSafeArea'}
									]),
								'selectionChange'
							)
							.children(
								// A slot for each turn: a page, or the two of a spread, with only the turns near the shown one holding art.
								Array.map(screen.turns, turn =>
									system
										.Tab<never>()
										.key(turn.key)
										.prop('value', turn.key)
										.children(
											screen
												.tapped(system.Group<never>().prop('modifiers', [{$type: 'onTapGesture'}]), 'globalEvent')
												.children(
													Array.isReadonlyArrayNonEmpty(turn.pages) &&
														system
															.RNHost<never>()
															.prop('modifiers', [
																{$type: 'frame', height: screen.readerSize.height, width: screen.readerSize.width}
															])
															.children(
																h.view
																	.style({height: screen.readerSize.height, width: screen.readerSize.width})
																	.children(
																		// While any page of the turn decodes, the last spread drawn whole stays, and the new pages wait unseen behind it.
																		Array.map(turn.held, page =>
																			wrapped(h, `held:${page.index}`, placed(screen, turn.held, page.side), {
																				hidden: false
																			})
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
																			const wrapper = wrapped(
																				h,
																				`${screen.renderer}:${page.index}:${page.src}`,
																				place,
																				{hidden: Array.isReadonlyArrayNonEmpty(turn.held)}
																			).prop('accessibilityElementsHidden', !page.visible)
																			if (page.failed) {
																				return wrapper.children(
																					system
																						.Host<never>()
																						.style({height: '100%', width: '100%'})
																						.children(
																							unavailable(
																								system,
																								page.network ? 'This page needs the network' : 'Page unavailable',
																								Option.some({
																									label: 'Reload page',
																									press: (el, event) => screen.retryPage(el, event, page.src)
																								}),
																								'exclamationmark.triangle'
																							)
																						)
																				)
																			}
																			return wrapper.children(
																				Option.match(page.file, {
																					onNone: Function.constUndefined,
																					onSome: file => {
																						const location = [page.index, page.src, screen.renderer, file] as const
																						return screen
																							.shape(
																								screen.shape(image(file), 'error', ...location),
																								'load',
																								...location
																							)
																							.prop('accessible', page.visible)
																							.prop('accessibilityLabel', `Page ${page.index + 1}`)
																							.prop('resizeMode', 'contain')
																							.style({height: place?.height ?? '100%', width: '100%'})
																					}
																				}),
																				!page.nativeLoaded &&
																					Array.isReadonlyArrayEmpty(turn.held) &&
																					system
																						.Host<never>()
																						.key('progress')
																						.style({height: '100%', position: 'absolute', width: '100%'})
																						.prop('pointerEvents', 'none')
																						.children(
																							centered(
																								system
																									.Progress<never>()
																									.prop('modifiers', [
																										{
																											$type: 'accessibilityLabel',
																											label: `Loading page ${page.index + 1}`
																										}
																									])
																							)
																						)
																			)
																		})
																	)
															)
												)
										)
								),
								// Until the next chapter's pages arrive, its place at the end of the strip says so, or offers to ask again.
								screen.edge !== undefined &&
									system
										.Tab<never>()
										.key(screen.edge.key)
										.prop('value', screen.edge.key)
										.children(
											screen
												.tapped(system.Group<never>().prop('modifiers', [{$type: 'onTapGesture'}]), 'globalEvent')
												.children(
													screen.edge.failed
														? unavailable(
																system,
																`Chapter ${screen.edge.number} unavailable`,
																Option.some({
																	label: 'Retry',
																	press: (el, event) => screen.retryChapter(el, event, true)
																}),
																'exclamationmark.triangle'
															)
														: system
																.Column<never>()
																.prop('spacing', 12)
																.children(
																	system.Progress<never>(),
																	systemText<never>(system, `Chapter ${screen.edge.number}`, 'headline')
																)
												)
										)
							)
					)
		)
}
