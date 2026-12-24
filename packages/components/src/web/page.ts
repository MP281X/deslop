import {Effect, Layer, Predicate} from 'effect'

import type {Component, Router, View} from 'effect/ui'
import {BrowserHost, BrowserRouter, Html} from 'effect/ui/html'

import {layerKeyboard} from './keyboard.ts'

export type WebHost<M = never> = Html.H<M>
export type WebVocabulary = View.Vocabulary<Html.Elements>

// Shows the component `app` builds from the HTML elements in `root`, with the command bar and keys every app shares.
export function mountWeb<Name extends string, Props, Model, Msg, Events, R, V extends View.Elements, RP = never>(
	app: (
		elements: WebVocabulary
	) => Component.Members<Name, Props, Model, Msg, Events, R, V, unknown> & BrowserHost.HtmlRoot<V>,
	props: Component.PropsInput<Props, never, RP>,
	root: HTMLElement
) {
	return Layer.merge(BrowserHost.mount(app(Html.vocabulary), props, root), layerKeyboard(root))
}

// Shows a page visitors open, such as the public profile: without the palette, which would list the private apps to them.
export function mountPublicWeb<Name extends string, Props, Model, Msg, Events, R, V extends View.Elements, RP = never>(
	app: (
		elements: WebVocabulary
	) => Component.Members<Name, Props, Model, Msg, Events, R, V, unknown> & BrowserHost.HtmlRoot<V>,
	props: Component.PropsInput<Props, never, RP>,
	root: HTMLElement
) {
	return BrowserHost.mount(app(Html.vocabulary), props, root)
}

export function mountPage(
	routes: Router.Routes,
	mount: (root: HTMLElement) => Layer.Layer<never, never, Router.Services>
) {
	const root = document.getElementById('root')
	if (Predicate.isNull(root)) throw new TypeError('Missing application mount element with id "root"')
	// An installed page or Safari draws under the status bar, the system column and the home indicator. The frame keeps clear of the side insets; the shell and the reader take the top and bottom insets inside their own bars, so a bar's surface runs to the screen's edge with no empty band under it. The insets are 0 in a desktop browser.
	root.style.boxSizing = 'border-box'
	root.style.padding = '0 env(safe-area-inset-right) 0 env(safe-area-inset-left)'

	// The browser's history would keep what a screen showed after a sign-out; the saved copy opens as fast.
	mount(root).pipe(Layer.provide(BrowserRouter.layer({restore: false, routes})), Layer.launch, Effect.runFork)
}
