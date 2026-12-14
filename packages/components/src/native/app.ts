// oxlint-disable-next-line import/no-unassigned-import -- Install timers and XHR before Expo fetch loads, including on phones without the shell.
import 'react-native/setup-env'

import {Native, NativeApp} from '@effect/ui-native'

import type {Layer} from 'effect'

import type {Component, View} from 'effect/ui'

export type PhoneVocabulary = View.Vocabulary<Native.Elements>

// Registers the iPhone surface that shows the component `app` builds from the native elements, with `provide` giving it its services.
export function registerPhone<
	Name extends string,
	Props,
	Model,
	Msg,
	Events,
	R,
	V extends View.Elements,
	A,
	RP = never
>(
	app: (
		elements: PhoneVocabulary
	) => Component.Members<Name, Props, Model, Msg, Events, R, V, unknown> & NativeApp.NativeRoot<V>,
	props: Component.PropsInput<Props, never, RP>,
	provide: (
		mounted: Layer.Layer<never, never, Exclude<R | RP, Native.Host> | NativeApp.Surface>
	) => Layer.Layer<A, never, NativeApp.Surface>
) {
	NativeApp.register(provide(NativeApp.mount(app(Native.vocabulary), props)))
}
