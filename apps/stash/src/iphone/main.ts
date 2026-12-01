import 'react-native/Libraries/Core/setUpXHR'

import {Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {Native, NativeApp} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {Array, Boolean, Effect, Function, Layer, Option, Queue, Result, Stream} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import AppState from 'react-native/Libraries/AppState/AppState'
import Linking from 'react-native/Libraries/Linking/Linking'
import Share from 'react-native/Libraries/Share/Share'
import Dimensions from 'react-native/Libraries/Utilities/Dimensions'

import {isWide} from '@deslop/components/model'
import type {PaneLeaf} from '@deslop/components/model'
import {ListDetail} from '@deslop/components/native'
import {clipboardOffers, clipboardRevision} from '@deslop/components/native/clipboard'
import {nativeComponents} from '@deslop/components/native/components'
import {expoUi} from '@deslop/components/native/expo-ui'
import {NativeTheme, nativeStyles} from '@deslop/components/native/theme'
import type {Scheme} from '@deslop/components/styles'
import {hues, palettes} from '@deslop/components/styles'
import {nativeSession} from '@deslop/runtime/iphone/session'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {StashApp} from '#app'
import type {StashScreen} from '#app'
import {Device, StashRoute, layerStash, showsDetail} from '#reads'
import {Workspace} from '#view'
import type {StashUi} from '#view'

import {parseBody} from '#markdown/screen.ts'
import {blocks} from '#markdown/view.ts'
import type {H, Content} from '#markdown/view.ts'
import {StashNative, Picture, Gallery} from '#media/view.ts'
import type {TagName, NotesError} from '#notes/contract.ts'
import {Clipboard, atDevice, copiedLink} from '#notes/shared.ts'
import {reportActions} from '#notes/view.ts'

function TagChip(h: H, screen: StashScreen, scheme: Scheme, options: {count?: number; label: string; tag?: TagName}) {
	const palette = palettes[scheme]
	const selected = screen.tag === options.tag
	const label = Boolean.match(options.count === undefined, {
		onFalse: () => `${options.label}  ${options.count}`,
		onTrue: Function.constant(options.label)
	})
	return Pressable(h, {
		element: screen.filter(screen.filter(h.view, 'press', options.tag), 'accessibilityTap', options.tag),
		props: {pressedStyle: {backgroundColor: palette.raised}}
	})
		.prop('accessible', true)
		.prop('accessibilityLabel', label)
		.prop('accessibilityRole', 'button')
		.prop('accessibilityState', {selected})
		.style({
			alignItems: 'center',
			backgroundColor: Boolean.match(selected, {
				onFalse: Function.constant(palette.surface),
				onTrue: Function.constant(palette.control)
			}),
			borderRadius: 17,
			justifyContent: 'center',
			minHeight: 34,
			paddingHorizontal: 14
		})
		.children(
			h.text
				.style({
					color: Boolean.match(selected, {
						onFalse: Function.constant(palette.secondary),
						onTrue: Function.constant(palette.ink)
					}),
					fontSize: 14,
					lineHeight: 20
				})
				.children(label)
		)
}

function problem(h: H, scheme: Scheme, text: string, failed: boolean, retry?: Content) {
	const styles = nativeStyles(scheme)
	return h.view
		.style({alignItems: 'center', flexDirection: 'row', gap: 8})
		.children(
			failed && h.view.style({...styles.dot, backgroundColor: palettes[scheme].error}),
			h.text.style({...styles.line, flexShrink: 1}).children(text),
			retry
		)
}

const system = expoUi(expoUiPackage.version)

const App = StashApp(Native.vocabulary, (host, view) =>
	NativeTheme(host, scheme => {
		const styles = nativeStyles(scheme)
		const components = nativeComponents<never>({hue: hues.stash, scheme, system})
		const drawing: StashUi<H, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>> = {
			...components,
			body: (h, screen, raw) =>
				Result.match(parseBody(raw), {
					onFailure: () => h.text.style(nativeStyles(scheme).body).prop('selectable', true).children(raw),
					onSuccess: document => h.view.style({gap: 12}).children(blocks(h, screen, scheme, document.blocks))
				}),
			denied: h => h.text.style(styles.line).children('Access denied'),
			header: Function.constUndefined,
			list: (h, _screen, rows, note) => h.view.children(rows, note),
			// The tags in a capsule floating over the foot of the list, in thumb's reach: opaque, with a hairline, scrolling sideways through every tag.
			listBar: (h, screen) => {
				if (Array.isReadonlyArrayEmpty(screen.tags)) return undefined
				const palette = palettes[scheme]
				return h.view
					.prop('accessibilityLabel', 'Filter by tag')
					.style({
						backgroundColor: palette.surface,
						borderColor: palette.glassEdge,
						borderRadius: 24,
						borderWidth: 0.5,
						overflow: 'hidden'
					})
					.children(
						h.scroll
							.prop('horizontal', true)
							.prop('showsHorizontalScrollIndicator', false)
							.contentContainerStyle({alignItems: 'center', gap: 4, padding: 5})
							.children(
								TagChip(h, screen, scheme, {label: 'All'}),
								Array.map(screen.tags, entry =>
									TagChip(h, screen, scheme, {label: entry.tag, tag: entry.tag}).key(entry.tag)
								)
							)
					)
			},
			loadingNote: h => components.skeleton(h),
			meta: (h, note) =>
				h.view
					.style({flexDirection: 'row', gap: 10, justifyContent: 'space-between'})
					.children(
						h.text.style({...styles.line, flexShrink: 1}).children(note.source),
						h.text.style({...styles.line, fontVariant: ['tabular-nums']}).children(note.saved)
					),
			noteStatus: (h, text, failed) => problem(h, scheme, text, failed),
			pictures: (h, note) => Gallery(h, {key: note.id, props: {paths: note.pictures, scheme}}),
			retry: (h, screen, text) =>
				problem(h, scheme, text, true, components.button(h, {label: 'Retry', press: screen.retry})),
			sheet: (h, screen) => ({
				body: screen
					.draftInput(h.input, 'input')
					.style({...styles.body, minHeight: 140})
					.prop('accessibilityLabel', 'Write a note')
					.prop('autoFocus', true)
					.prop('maxLength', 20_000)
					.prop('multiline', true)
					.prop('placeholderTextColor', styles.line.color)
					.placeholder('Write a note')
					.value(screen.draft),
				height: 0.8,
				toolbar: {actions: screen.composeActions, choose: screen.choose}
			}),
			stage: (h, screen, options, notice) =>
				h.view.style(styles.frame).children(
					ListDetail<never, never>(h, options, scheme, system, {scrollRows: true}),
					notice,
					Boolean.match(screen.report === undefined, {
						onFalse: () =>
							h.view
								.prop('accessibilityRole', 'alert')
								.style({
									backgroundColor: palettes[scheme].surface,
									borderRadius: 10,
									bottom: 34,
									gap: 8,
									left: 12,
									padding: 14,
									position: 'absolute',
									right: 80
								})
								.children(
									h.text.style(nativeStyles(scheme).body).children(screen.report),
									reportActions(h, screen, components)
								),
						onTrue: Function.constUndefined
					})
				),
			summary: (h, text) =>
				h.text
					.style({...styles.body, color: styles.line.color})
					.prop('selectable', true)
					.children(text),
			tags: (h, screen, tags) =>
				h.view
					.style({flexDirection: 'row', flexWrap: 'wrap', gap: 6})
					.children(
						Array.map(tags, entry =>
							TagChip(h, screen, scheme, {count: entry.count, label: entry.tag, tag: entry.tag}).key(entry.tag)
						)
					),
			thumbnail: (h, path) =>
				Picture(h, {key: path, props: {height: 52, label: '', path, scheme, thumbnail: true, width: 52}})
		}
		return Workspace(host, view, drawing)
	})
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
		Layer.provideMerge(layerStash, Layer.merge(layerDevice, layerShell))
	)
)
