import type {Router} from '@effect/ui'
import {BrowserRouter} from '@effect/ui/html'

import {Effect, Layer, Predicate, pipe} from 'effect'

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

	pipe(
		mount(root),
		Layer.provide(BrowserRouter.layer({routes})),
		Layer.launch,
		// oxlint-disable-next-line eslint/no-restricted-properties -- The browser owns this root for the life of the page.
		Effect.runFork
	)
}
