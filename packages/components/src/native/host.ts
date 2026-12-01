import {Native} from '@effect/ui-native'

import {Function} from 'effect'

type NativeView<Tag extends string> = <M>() => Native.ViewElement<M, never, Record<string, unknown>, Tag>

export function native<Tag extends string>(tag: Tag, viewName: string, props?: Native.ViewKind['props']) {
	// The registered builder has no handlers until a component adds its own.
	const view: NativeView<Tag> = Function.constant(
		Native.defineView(() => new Native.ViewElement<never, never, Record<string, unknown>, Tag>(tag), {props, viewName})
	)
	return view
}

export const NativeImage = native('designImage', 'RCTImageView')
