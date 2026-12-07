// oxlint-disable-next-line import/no-unassigned-import -- Effect UI native skips React Native's renderer, so iPhone code starts its XHR itself.
import 'react-native/Libraries/Core/setUpXHR'

import {Native, NativeApp} from '@effect/ui-native'

import {Effect, Layer, Option, Queue, Stream} from 'effect'

import {Router} from 'effect/ui'
import {notificationAsync, NotificationFeedbackType} from 'expo-haptics'
import AppState from 'react-native/Libraries/AppState/AppState'
import Linking from 'react-native/Libraries/Linking/Linking'

import {clipboardOffers, clipboardRevision} from '@deslop/components/native/clipboard'
import {NativeTheme} from '@deslop/components/native/theme'
import {nativeSession} from '@deslop/runtime/iphone/session'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {StashApp} from '#app'
import {Device, StashRoute, layerStash} from '#reads'

import {StashPhone} from '#home/iphone.ts'
import {StashNative} from '#media/iphone.ts'
import type {NotesError} from '#notes/contract.ts'
import {Clipboard, atDevice, copiedLink} from '#notes/shared.ts'
import {TagDetail} from '#rules/iphone.ts'

const App = StashApp(Native.vocabulary, (host, screen) =>
	NativeTheme(host, scheme => StashPhone(host, screen, scheme, page => TagDetail(host, screen, scheme, page)))
)

const activation = Stream.callback<void>(queue =>
	Effect.acquireRelease(
		Effect.sync(() => {
			Queue.offerUnsafe(queue, undefined)
			return AppState.addEventListener('change', state => {
				if (state === 'active') Queue.offerUnsafe(queue, undefined)
			})
		}),
		listener => Effect.sync(() => listener.remove())
	)
)

const pasted = atDevice('The clipboard could not be read.', StashNative.paste)

// The phone reads the clipboard, opens posts in their apps, and hands over the saves the share extension queued.
const layerDevice = Layer.succeed(Device, {
	activation,
	clipboard: Option.some(
		clipboardOffers<Clipboard, NotesError>({
			confirm: 'Save',
			question: kind => (kind === 'image' ? 'Save copied photo?' : 'Save copied link?'),
			read: kind =>
				Effect.gen(function* () {
					const copy = yield* pasted
					if (kind === 'image') {
						if (copy.image === undefined) return Option.none()
						return Option.some(Clipboard.cases.Photo.make({jpeg: copy.image}))
					}
					if (copy.text === undefined || copy.text === '') return Option.none()
					return Option.some(Clipboard.cases.Link.make({text: yield* copiedLink(copy.text)}))
				}),
			revision: clipboardRevision(StashNative.clipboardMetadata)
		})
	),
	drop: Option.none(),
	openLink: Effect.fnUntraced(function* (url: string) {
		yield* atDevice('The link could not be opened.', () => Linking.openURL(url))
	}),
	paste: Effect.gen(function* () {
		const clipboard = yield* pasted
		if (clipboard.image !== undefined) return Clipboard.cases.Photo.make({jpeg: clipboard.image})
		return Clipboard.cases.Link.make({text: yield* copiedLink(clipboard.text ?? '')})
	}),
	retryShare: (id: string) => atDevice('The share could not be sent.', () => StashNative.retryShare(id)),
	savePhoto: (id, jpeg) =>
		atDevice('Stash did not confirm the photo was saved.', () => StashNative.saveImage(id, jpeg)),
	saved: Effect.ignore(
		atDevice('Haptic unavailable', () => notificationAsync(NotificationFeedbackType.Success)),
		{log: 'Warn', message: 'iOS could not play the success cue'}
	),
	settleShares: atDevice('Queued shares could not be sent.', StashNative.settleShares)
})

// The share extension reads the session this module keeps, so the shell signs in to it, and an app that cannot reach Auth is still signed out here.
const layerShell = layerIPhoneShell({
	keepView: true,
	name: 'stash',
	replace: StashRoute.isAnyOf(['Tag']),
	route: StashRoute,
	store: nativeSession(StashNative)
})

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(StashRoute)),
		Layer.provideMerge(layerStash, Layer.merge(layerDevice, layerShell))
	)
)
