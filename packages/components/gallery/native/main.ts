import {Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {Native, NativeApp} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {Layer} from 'effect'

import {renderGallery} from '#gallery/list.ts'
import type {GalleryMessage, dismissSheet, togglePending, closeReader} from '#gallery/selection.ts'
import {GalleryRoute, makeGallery} from '#gallery/selection.ts'
import {nativeComponents} from '#src/native/components.ts'
import {nativeStyles} from '#src/native/theme.ts'
import type {PaneLeaf} from '#src/shared/model.ts'
import {hues} from '#src/shared/styles.ts'

const styles = nativeStyles('dark')
const ui = nativeComponents<GalleryMessage>({hue: hues.deploy, scheme: 'dark'})

const Gallery = makeGallery(Native.vocabulary, (h, options) => {
	function action(text: string, onPress: typeof dismissSheet | typeof closeReader | typeof togglePending) {
		return Pressable(h, {onPress, props: {pressedStyle: {backgroundColor: '#2b2b2b'}}})
			.prop('accessible', true)
			.prop('accessibilityRole', 'button')
			.prop('accessibilityLabel', text)
			.on('accessibilityTap', onPress)
			.style(styles.control)
			.children(h.text.style(styles.body).children(text))
	}
	return renderGallery<typeof h, PaneLeaf<Native.NoTextInput<GalleryMessage>>, View.Content<GalleryMessage>>(
		h,
		options,
		ui,
		{
			action,
			reader: (detail, closer) =>
				h.view.style({backgroundColor: '#090909', flex: 1, padding: 24}).children(detail, closer),
			sheetBody: () =>
				h.view
					.style({gap: 8})
					.children(
						h.text.style(styles.heading).children('Paste a link'),
						h.text.style(styles.body).children(`Save a URL from the clipboard to ${options.visibility}.`)
					)
		}
	)
})

NativeApp.register(
	Layer.provide(NativeApp.mount(Gallery, Router.props(GalleryRoute)), Router.memory({routes: GalleryRoute}))
)
