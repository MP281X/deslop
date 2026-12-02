import type {Native} from '@effect/ui-native'
import {Pan, Pressable} from '@effect/ui-native/kit'

import {Array, Boolean, Function} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}

import type {nativeComponents} from '@deslop/components/native/components'
import {expoUi, hostedContextMenu} from '@deslop/components/native/expo-ui'
import {NativeImage} from '@deslop/components/native/host'
import {nativeColor, nativeStyles} from '@deslop/components/native/theme'
import {colors} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {OpmScreen} from '#app'

import {downloadPage} from '#navigation/screen.ts'

const PAGE_EDGES = {
	left: {alignItems: 'flex-end', left: 0, marginRight: 0.5, right: '50%'},
	right: {alignItems: 'flex-start', left: '50%', marginLeft: 0.5, right: 0},
	single: {alignItems: 'center', left: 0, right: 0}
} as const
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
	scheme: Scheme,
	button: ReturnType<typeof nativeComponents<never>>['button']
) {
	const styles = nativeStyles(scheme)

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
				Boolean.match(reader.waiting, {
					onFalse: () => h.text.style(styles.line).children('Chapter unavailable'),
					onTrue: () =>
						h.view
							.style({
								aspectRatio: 0.71,
								backgroundColor: nativeColor(scheme, colors.control),
								height: '100%',
								maxWidth: '100%'
							})
							.prop('accessible', true)
							.prop('accessibilityState', {busy: true})
							.prop('accessibilityLabel', 'Loading chapter')
				}),
			Array.map(screen.pages, page => {
				const wrapper = h.view
					.key(`${screen.renderer}:${page.index}:${page.src}`)
					.style({
						...PAGE_EDGES[page.side],
						bottom: 0,
						justifyContent: 'center',
						opacity: Boolean.match(page.visible, {onFalse: Function.constant(0), onTrue: Function.constant(1)}),
						position: 'absolute',
						top: 0
					})
					.prop('accessibilityElementsHidden', !page.visible)
					.prop(
						'pointerEvents',
						Boolean.match(page.visible, {onFalse: Function.constant('none'), onTrue: Function.constant('box-none')})
					)
				if (page.failed) {
					return wrapper.children(
						page.visible &&
							button(h, {
								label: Boolean.match(page.network, {
									onFalse: Function.constant('Reload page'),
									onTrue: Function.constant('This page needs the network. Retry')
								}),
								press: (el, event) => screen.retryPage(el, event, page.src)
							})
					)
				}
				const mounted = screen.watch(wrapper, downloadPage(page, screen.renderer))
				const uri = page.file
				if (uri === undefined) return mounted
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
				const size = Boolean.match(page.side === 'single', {
					onFalse: () => ({aspectRatio: page.aspect, height: '100%', maxWidth: '100%'}) as const,
					onTrue: () => ({height: '100%', width: '100%'}) as const
				})
				return mounted.children(menu.style(size))
			})
		)
}
