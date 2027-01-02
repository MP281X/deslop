import {Cause, Effect, Layer, Option, Predicate} from 'effect'

import type {Component, Renderer, Router, View} from 'effect/ui'
import {BrowserHost, BrowserRouter, Html, HtmlHydrate, HtmlServer} from 'effect/ui/html'

import {layerKeyboard} from './keyboard.ts'
import {layerPictures} from './pictures.ts'

export type WebHost<M = never> = Html.H<M>
export type WebVocabulary = View.Vocabulary<Html.Elements>

// Shows the component `app` builds from the HTML elements in `root`, with the keys and pictures every app shares.
export function mountWeb<Name extends string, Props, Model, Msg, Events, R, V extends View.Elements, RP = never>(
	app: (
		elements: WebVocabulary
	) => Component.Members<Name, Props, Model, Msg, Events, R, V, unknown> & BrowserHost.HtmlRoot<V>,
	props: Component.PropsInput<Props, never, RP>,
	root: HTMLElement
) {
	return Layer.mergeAll(BrowserHost.mount(app(Html.vocabulary), props, root), layerKeyboard(root), layerPictures(root))
}

// A page visitors open, such as the public profile, as the server draws it once, to read and print before any script arrives: its markup, and its state as JSON a script element can hold.
export function drawPublicWeb<Name extends string, Model, Msg, Events, R, V extends View.Elements>(
	app: (
		elements: WebVocabulary
	) => Component.Members<Name, object, Model, Msg, Events, R, V, unknown> & BrowserHost.HtmlRoot<V>
) {
	return Effect.map(HtmlServer.renderToHtml(app(Html.vocabulary), {}, {static: true}), page => {
		const [failure] = page.failures
		if (Predicate.isNotUndefined(failure)) throw Cause.squash(failure.cause)
		return {html: page.html, state: HtmlServer.serializeState(page.state)}
	})
}

// Shows a public page in `root`, without the apps' keys: with the state the server drew it with, takes over what stands there and keeps its scroll, selection and focus; otherwise replaces it.
export function showPublicWeb<Name extends string, Model, Msg, Events, R, V extends View.Elements>(
	app: (
		elements: WebVocabulary
	) => Component.Members<Name, object, Model, Msg, Events, R, V, unknown> & BrowserHost.HtmlRoot<V>,
	root: HTMLElement,
	served: Option.Option<Renderer.State>
) {
	return Option.match(served, {
		onNone: () => {
			root.replaceChildren()
			return BrowserHost.mount(app(Html.vocabulary), {}, root)
		},
		onSome: state => HtmlHydrate.hydrate(app(Html.vocabulary), {}, root, state)
	})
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
