import type {Native} from '@effect/ui-native'

import {Boolean, Function} from 'effect'

import type {ExpoUi} from './expo-ui.ts'
import {native} from './host.ts'
import {nativeStyles} from './theme.ts'
import {PaneToolbar} from './toolbar.ts'

import {paneChildren} from '#src/shared/model.ts'
import type {ListParts, SheetOptions, detailState} from '#src/shared/model.ts'
import {palettes} from '#src/shared/styles.ts'
import type {Scheme} from '#src/shared/styles.ts'

const SCREEN_STYLE = {bottom: 0, left: 0, position: 'absolute', right: 0, top: 0} as const satisfies Native.ViewStyle

// Use the linked Fabric views without importing their React components.
export const Stack = native('designStack', 'RNSScreenStack')
const Screen = native('designScreen', 'RNSScreen')
export const SafeArea = native('designSafeArea', 'RNCSafeAreaView')

export function screen<M>(id: string, backgroundColor: string) {
	return Screen<M>()
		.key(id)
		.style({...SCREEN_STYLE, backgroundColor})
		.prop('activityState', 2)
		.prop('screenId', id)
}

export function Sheet<M, R>(
	h: Native.H<M>,
	options: SheetOptions<Native.NoTextInput<M, R>>,
	scheme: Scheme,
	system?: ExpoUi,
	keyboardInsets = true
) {
	if (!options.open) return undefined
	const styles = nativeStyles(scheme)
	const height = options.height ?? 0.4
	const detents = Boolean.match(system !== undefined && height < 1, {
		onFalse: () => [height],
		onTrue: () => [height, 1]
	})
	const sheet = Screen<M>()
		.key('sheet')
		.style({...SCREEN_STYLE, backgroundColor: styles.sheet.backgroundColor})
		.prop('activityState', 2)
		.prop('screenId', 'sheet')
		.prop('stackPresentation', 'formSheet')
		.prop('sheetAllowedDetents', detents)
		.prop('sheetExpandsWhenScrolledToEdge', system !== undefined)
		.prop('sheetGrabberVisible', options.pending !== true)
		.prop('gestureEnabled', options.pending !== true)
	const actions =
		options.actions !== undefined &&
		h.view
			.style({...styles.sheetActions, ...(system !== undefined && {marginTop: 'auto'})})
			.children(paneChildren(options.actions))
	const body = h.view.style({...styles.sheet, flex: 1, paddingTop: 24}).children(
		PaneToolbar(h, scheme, options.toolbar, undefined, system),
		h.scroll
			.style(styles.pane)
			.contentContainerStyle({...(system !== undefined && {flexGrow: 1, gap: 16})})
			.prop('automaticallyAdjustKeyboardInsets', keyboardInsets)
			.prop('contentInsetAdjustmentBehavior', 'automatic')
			.prop(
				'keyboardShouldPersistTaps',
				Boolean.match(system !== undefined, {
					onFalse: Function.constUndefined,
					onTrue: Function.constant('handled' as const)
				})
			)
			.children(
				h.text.style(styles.heading).prop('accessibilityRole', 'header').children(options.label),
				paneChildren(options.body),
				system !== undefined && actions
			),
		system === undefined && actions
	)
	const element = Boolean.match(options.pending === true, {
		onFalse: () => options.dismiss(sheet, 'dismissed'),
		onTrue: Function.constant(sheet)
	})
	return element.children(
		SafeArea<M>()
			.style(styles.pane)
			.prop('edges', {bottom: 'off', left: 'additive', right: 'additive', top: 'off'})
			.children(body)
	)
}

export function listArea<M>(scheme: Scheme, split = false) {
	return SafeArea<M>()
		.style(nativeStyles(scheme).frame)
		.prop('edges', {
			bottom: 'off',
			left: 'additive',
			right: 'additive',
			top: Boolean.match(split, {onFalse: Function.constant('off'), onTrue: Function.constant('additive')})
		})
}

export function listStyle(parts: ListParts, scheme: Scheme) {
	if (!parts.showSidebar) return nativeStyles(scheme).pane
	return {
		borderRightColor: palettes[scheme].rule,
		borderRightWidth: 1,
		display: Boolean.match(parts.listHidden, {
			onFalse: Function.constant('flex' as const),
			onTrue: Function.constant('none' as const)
		}),
		width: parts.splitWidth
	} satisfies Native.ViewStyle
}

export function displayParts(
	frame: ListParts,
	detail: ReturnType<typeof detailState>['props'],
	compact: boolean,
	arranged: boolean
) {
	if (compact) return {...frame, activeId: undefined, listHidden: false, showSidebar: false, wide: false}
	if (arranged) return {...frame, activeId: detail.id ?? detail.defaultId, showSidebar: true, wide: true}
	return frame
}
