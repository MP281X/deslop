import {Array, Effect, Layer, MutableRef, Option, Predicate, pipe} from 'effect'

import type {Component, Router, View} from 'effect/ui'
import {BrowserHost, BrowserRouter, Html} from 'effect/ui/html'

export type WebHost<M = never> = Html.H<M>
export type WebVocabulary = View.Vocabulary<Html.Elements>

// Shows the component `app` builds from the HTML elements in `root`.
export function mountWeb<Name extends string, Props, Model, Msg, Events, R, V extends View.Elements, RP = never>(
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
	// An installed page draws under the status bar, the system column and the home indicator, so the frame keeps inside the safe area; the insets are 0 in a browser.
	root.style.boxSizing = 'border-box'
	root.style.padding =
		'env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'

	const page = root.ownerDocument.documentElement
	if (page.hasAttribute('data-design-first-load')) {
		// Only the pending panes present at the first mount inherit navigation's deadline.
		const panes = MutableRef.make(Option.none<readonly Element[]>())
		const initial = new MutationObserver(() => {
			if (root.firstElementChild === null) return
			if (
				pipe(
					MutableRef.get(panes),
					Option.getOrElse(() => {
						const first = Array.fromIterable(root.querySelectorAll('[data-design-pending]'))
						for (const pane of first) pane.setAttribute('data-design-first-pending', '')
						MutableRef.set(panes, Option.some(first))
						return first
					}),
					Array.some(pane => root.contains(pane))
				)
			) {
				return
			}
			page.removeAttribute('data-design-first-load')
			initial.disconnect()
		})
		initial.observe(root, {childList: true, subtree: true})
	}

	mount(root).pipe(Layer.provide(BrowserRouter.layer({routes})), Layer.launch, Effect.runFork)
}
