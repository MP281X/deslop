import 'react-native/Libraries/Core/setUpXHR'

import {Native, NativeApp} from '@effect/ui-native'

import {Boolean, Effect, Function, Layer, Option, Queue, Stream} from 'effect'

import {Router} from 'effect/ui'
import {notificationAsync, NotificationFeedbackType} from 'expo-haptics'
import AppState from 'react-native/Libraries/AppState/AppState'
import Linking from 'react-native/Libraries/Linking/Linking'
import Share from 'react-native/Libraries/Share/Share'
import Dimensions from 'react-native/Libraries/Utilities/Dimensions'

import {isWide} from '@deslop/components/model'
import {clipboardOffers, clipboardRevision} from '@deslop/components/native/clipboard'
import {NativeTheme} from '@deslop/components/native/theme'
import {nativeSession} from '@deslop/runtime/iphone/session'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {StashApp} from '#app'
import {Device, StashRoute, showsDetail} from '#reads'

import {StashPhone} from '#listing/iphone.ts'
import {StashNative, indexed} from '#media/iphone.ts'
import type {NotesError} from '#notes/contract.ts'
import {Clipboard, atDevice, copiedLink} from '#notes/shared.ts'

const App = StashApp(Native.vocabulary, (host, screen) => NativeTheme(host, scheme => StashPhone(host, screen, scheme)))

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

const paste = Effect.gen(function* () {
	const clipboard = yield* pasted
	if (clipboard.image !== undefined) return Clipboard.cases.Photo.make({jpeg: clipboard.image})
	return Clipboard.cases.Link.make({text: yield* copiedLink(clipboard.text ?? '')})
})

// The phone reads the clipboard and shares through the system, keeps the draft in the native module, and hands over the shares the extension queued.
const layerDevice = Layer.succeed(Device, {
	activation,
	clipboard: clipboardOffers<Clipboard, NotesError>({
		confirm: 'Save',
		question: kind =>
			Boolean.match(kind === 'image', {
				onFalse: Function.constant('Save copied link?'),
				onTrue: Function.constant('Save copied photo?')
			}),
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
	}),
	committed: Effect.ignore(
		atDevice('Haptic unavailable', () => notificationAsync(NotificationFeedbackType.Success)),
		{log: 'Warn', message: 'iOS could not play the success cue'}
	),
	narrow: () => !isWide(Dimensions.get('window')),
	openLink: Effect.fnUntraced(function* (url: string) {
		yield* atDevice('The link could not be opened.', () => Linking.openURL(url))
	}),
	paste,
	readDraft: StashNative.readDraft,
	savePhoto: (id, jpeg) =>
		atDevice('Stash did not confirm the photo was saved.', () => StashNative.saveImage(id, jpeg)),
	settleShares: atDevice('Queued shares could not be sent.', StashNative.settleShares),
	share: Effect.fnUntraced(function* (text: string) {
		yield* atDevice('The share sheet could not open.', () => Share.share({message: text}))
	}),
	writeDraft: StashNative.writeDraft
})

// The share extension reads the session this module keeps, so the shell signs in to it, and an app that cannot reach Auth is still signed out here.
const layerShell = layerIPhoneShell({
	keepView: true,
	name: 'stash',
	replace: showsDetail,
	route: StashRoute,
	store: nativeSession(StashNative)
})

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(StashRoute)),
		Layer.provideMerge(indexed, Layer.merge(layerDevice, layerShell))
	)
)
