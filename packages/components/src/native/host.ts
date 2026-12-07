import {Native} from '@effect/ui-native'

import {Function} from 'effect'

export function native<Tag extends string>(
	tag: Tag,
	viewName: string,
	kind: {readonly events?: Native.ViewKind['events']; readonly props?: Native.ViewKind['props']} = {}
): <M>() => Native.ViewElement<M, never, Record<string, unknown>, Tag> {
	// The registered builder has no handlers until a component adds its own.
	return Function.constant(
		Native.defineView(() => new Native.ViewElement<never, never, Record<string, unknown>, Tag>(tag), {
			events: kind.events,
			props: kind.props,
			viewName
		})
	)
}

export const NativeImage = native('designImage', 'RCTImageView')
