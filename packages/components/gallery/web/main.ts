import {Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {Button} from '@effect/ui-kit'
import {BrowserHost, BrowserRouter, Html} from '@effect/ui/html'

import {Effect, Layer, Predicate, pipe} from 'effect'

import {renderGallery} from '#gallery/list.ts'
import {GalleryRoute, makeGallery} from '#gallery/selection.ts'
import type {GalleryMessage, dismissSheet, togglePending, closeReader} from '#gallery/selection.ts'
import type {PaneLeaf} from '#src/shared/model.ts'
import {designVariables, hues} from '#src/shared/styles.ts'
import {webComponents} from '#src/web/components.ts'
import {styles, webStyle} from '#src/web/design.ts'

const ui = webComponents<GalleryMessage>({hue: hues.deploy})

const Gallery = makeGallery(Html.vocabulary, (h, options) => {
	function action(text: string, onPress: typeof dismissSheet | typeof closeReader | typeof togglePending) {
		return Button(h, {onPress})
			.style({...webStyle(styles.control), border: '0', color: styles.title.color})
			.children(text)
	}
	return renderGallery<typeof h, PaneLeaf<View.Input<GalleryMessage>>, View.Content<GalleryMessage>>(h, options, ui, {
		action,
		reader: (detail, closer) =>
			h.div
				.style({backgroundColor: '#090909', boxSizing: 'border-box', flex: '1', padding: '24px'})
				.children(detail, closer),
		sheetBody: () =>
			h.div.children(
				h.h2.style(webStyle(styles.heading)).children('Paste a link'),
				h.p.style(webStyle(styles.body)).children(`Save a URL from the clipboard to ${options.visibility}.`)
			)
	})
})

for (const entry of designVariables('dark')) document.documentElement.style.setProperty(entry[0], entry[1])

const root = document.getElementById('root')
if (!Predicate.isNull(root)) {
	pipe(
		BrowserHost.mount(Gallery, Router.props(GalleryRoute), root),
		Layer.provide(BrowserRouter.layer({routes: GalleryRoute})),
		Layer.launch,
		// oxlint-disable-next-line eslint/no-restricted-properties -- BrowserHost owns the page-lifetime scope.
		Effect.runFork
	)
}
