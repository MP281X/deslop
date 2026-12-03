import type {Native} from '@effect/ui-native'
import {Pan, Pressable} from '@effect/ui-native/kit'

import {Array, Boolean, Function} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}

import {expoUi, hostedContextMenu} from '@deslop/components/native/expo-ui'
import {NativeImage} from '@deslop/components/native/host'
import {unavailable} from '@deslop/components/native/navigation'
import {nativeStyles} from '@deslop/components/native/theme'
import type {Scheme} from '@deslop/components/styles'

import type {OpmScreen} from '#app'

import {spreadFrame} from './screen.ts'

const PAGE_ACTIONS = [
	{id: 'copy', label: 'Copy', symbol: 'doc.on.clipboard'},
	{id: 'share', label: 'Share', symbol: 'square.and.arrow.up'}
] as const

export const system = expoUi(expoUiPackage.version)

export function image(src: string) {
	return NativeImage<never>()
		.prop('source', [{uri: src}])
		.prop('pointerEvents', 'none')
}

export function Reader(
	h: Native.H<never>,
	screen: OpmScreen,
	reader: NonNullable<OpmScreen['reader']>,
	scheme: Scheme
) {
	const styles = nativeStyles(scheme)
	const spread = spreadFrame(screen.pages, screen.readerSize)

	return screen.selection
		.back(
			Pan(h, {
				element: screen.gesture(Pressable(h, {element: screen.gesture(h.view, 'press')}), 'panEnd'),
				props: {axis: 'x', threshold: 8}
			}),
			'accessibilityEscape'
		)
		.key(reader.id)
		.style({...styles.pane, alignItems: 'center', justifyContent: 'center', overflow: 'hidden'})
		.prop('accessibilityLabel', reader.title)
		.children(
			!reader.ready &&
				system
					.Host<never>()
					.style({height: '100%', width: '100%'})
					.children(
						Boolean.match(reader.waiting, {
							onFalse: () => unavailable(system, 'Chapter unavailable'),
							onTrue: () =>
								(!screen.hideInitialPlaceholder || screen.interactiveChapter) &&
								system.Progress<never>().prop('modifiers', [{$type: 'accessibilityLabel', label: 'Loading chapter'}])
						})
					),
			Array.map(screen.pages, page => {
				const frame = {...spread, single: undefined}[page.side]
				const wrapper = h.view
					.key(`${screen.renderer}:${page.index}:${page.src}`)
					.style({
						alignItems: 'center',
						bottom: 0,
						justifyContent: 'center',
						left: frame?.left ?? 0,
						opacity: Boolean.match(page.visible, {onFalse: Function.constant(0), onTrue: Function.constant(1)}),
						position: 'absolute',
						right: Boolean.match(frame === undefined, {onFalse: Function.constUndefined, onTrue: Function.constant(0)}),
						top: 0,
						width: frame?.width
					})
					.prop('accessibilityElementsHidden', !page.visible)
					.prop(
						'pointerEvents',
						Boolean.match(page.visible, {onFalse: Function.constant('none'), onTrue: Function.constant('box-none')})
					)
				if (page.failed) {
					return wrapper.children(
						page.visible &&
							system
								.Host<never>()
								.style({height: '100%', width: '100%'})
								.children(
									unavailable(
										system,
										Boolean.match(page.network, {
											onFalse: Function.constant('Page unavailable'),
											onTrue: Function.constant('This page needs the network')
										}),
										'Reload page',
										(el, event) => screen.retryPage(el, event, page.src)
									)
								)
					)
				}
				const uri = page.file
				if (uri === undefined) return wrapper
				const location = [page.index, page.src, screen.renderer, uri] as const

				const menu = hostedContextMenu(
					system,
					screen
						.shape(screen.shape(image(uri), 'error', ...location), 'load', ...location)
						.prop('accessible', page.visible)
						.prop('accessibilityLabel', `Page ${page.index + 1}`)
						.prop('resizeMode', 'contain')
						.style({height: '100%', width: '100%'}),
					Boolean.match(page.nativeLoaded && page.visible, {
						onFalse: Array.empty,
						onTrue: Function.constant(PAGE_ACTIONS)
					}),
					(el, event, idOf) => screen.pageAction(el, event, idOf, page.index, page.src, uri)
				)
				return wrapper.children(menu.style({height: frame?.height ?? '100%', width: '100%'}))
			})
		)
}
