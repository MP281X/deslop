import 'react-native/Libraries/Core/setUpXHR'

import {Native, NativeApp} from '@effect/ui-native'

import {Array, Boolean, Effect, Function, Layer, Option, Predicate, Queue, Result, Schema, Stream, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {Router} from 'effect/ui'
import type {View} from 'effect/ui'
import {notificationAsync, NotificationFeedbackType} from 'expo-haptics'
import AppState from 'react-native/Libraries/AppState/AppState'
import Linking from 'react-native/Libraries/Linking/Linking'
import Share from 'react-native/Libraries/Share/Share'
import Dimensions from 'react-native/Libraries/Utilities/Dimensions'

import {isWide, paneChildren} from '@deslop/components/model'
import type {PaneLeaf, ToolbarAction} from '@deslop/components/model'
import {updateBar} from '@deslop/components/native'
import {clipboardOffers, clipboardRevision} from '@deslop/components/native/clipboard'
import {nativeComponents} from '@deslop/components/native/components'
import {DetailScroll} from '@deslop/components/native/detail-scroll'
import {expoUi, hosted, neutralTint, systemConfirmation} from '@deslop/components/native/expo-ui'
import {gallery} from '@deslop/components/native/gallery'
import {markdown} from '@deslop/components/native/markdown'
import {noteSplit, unavailable} from '@deslop/components/native/navigation'
import {systemText} from '@deslop/components/native/recycled'
import {NativeField} from '@deslop/components/native/search-binding'
import {NativeTheme, nativeStyles} from '@deslop/components/native/theme'
import {writingField} from '@deslop/components/native/writing-field'
import {hues, palettes} from '@deslop/components/styles'
import {nativeSession} from '@deslop/runtime/iphone/session'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {StashApp} from '#app'
import {Device, StashRoute, showsDetail} from '#reads'
import {MARK, Workspace} from '#view'
import type {StashUi} from '#view'

import {sourceItem} from '#listing/screen.ts'
import {directoryFilters, directoryRows, openDirectoryFilters} from '#listing/view.ts'
import {parseBody} from '#markdown/screen.ts'
import {StashNative, handoff, indexed, readingPane, readingSkeleton, readingState} from '#media/view.ts'
import {ImageType} from '#notes/contract.ts'
import type {NotesError} from '#notes/contract.ts'
import {Clipboard, atDevice, copiedLink, isWebLink} from '#notes/shared.ts'
import {reportActions} from '#notes/view.ts'

const system = expoUi(expoUiPackage.version)
type H = Native.H<never>

const pictures = gallery(system, path =>
	pipe(
		atDevice('Picture unavailable', () => StashNative.image(path)),
		Effect.map(result => {
			if (!Schema.is(ImageType)(result.type)) return ''
			return `data:${result.type};base64,${result.data}`
		}),
		Effect.catchTag('NotesError', () => Effect.succeed(''))
	)
)
const documentView = markdown(system, isWebLink)

const App = StashApp(Native.vocabulary, (host, view) =>
	NativeTheme(host, scheme => {
		const styles = nativeStyles(scheme)
		const showNoteProgress = !view.hideInitialPlaceholder || view.interactiveNote
		const components = nativeComponents<never>({hue: hues.stash, scheme, system})
		const listToolbar = {
			actions: Array.flatMap(view.queueActions, action => {
				if (action.id !== 'queue-options') return [action]
				const menu = Array.filter(action.menu ?? [], Predicate.not(sourceItem))
				if (Array.isReadonlyArrayEmpty(menu)) return []
				return [{...action, label: 'More', menu, symbol: 'ellipsis'} satisfies ToolbarAction]
			}),
			choose: view.choose
		}
		const drawing: Omit<StashUi<H, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>>, 'article'> = {
			...components,
			body: (_h, _screen, raw) =>
				Result.match(parseBody(raw), {
					onFailure: () => systemText<never>(system, raw, 'body'),
					onSuccess: document => documentView.column().children(documentView.blocks(document.blocks))
				}),
			button: (_h, options) => options.press(system.Button<never>().prop('label', options.label), 'buttonPress'),
			denied: () => readingState(system, 'doc.badge.exclamationmark', 'Access denied'),
			listBar: Function.constUndefined,
			loadingNote: () => showNoteProgress && system.Progress<never>(),
			meta: (_h, note) =>
				system
					.Stack<never>()
					.prop('spacing', 8)
					.prop('modifiers', [{$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}])
					.children(
						systemText<never>(system, note.source, 'caption'),
						systemText<never>(system, note.saved, 'caption')
					),
			noMatch: (_h, stash) => readingState(system, 'tray', 'No notes match', stash.clearFilters, 'Clear filter'),
			noteStatus: (_h, text, failed) =>
				Boolean.match(failed, {
					onFalse: () => systemText<never>(system, text, 'callout'),
					onTrue: () => unavailable(system, text)
				}),
			paragraph: (_h, text) => systemText<never>(system, text, 'body'),
			pictures: (h, note) => pictures.Gallery(h, {key: note.id, props: {paths: note.pictures}}),
			retry: (_h, stash, text) => unavailable(system, text, 'Retry', stash.retry),
			sheet: (h, stash) => ({
				body: writingField(h, system, {
					autoFocus: true,
					input: stash.draftInput,
					key: 'draft',
					label: 'Write a note',
					maxLength: 20_000,
					value: stash.draft
				}),
				toolbar: {actions: stash.composeActions, choose: stash.choose}
			}),
			stage: (h, stash, options, notice) => {
				const sheet = options.sheet
				const editor = Option.getOrUndefined(
					Option.filter(Option.fromUndefinedOr(sheet), request => request.open && request.confirmation === undefined)
				)
				const pane = NativeField(h, {
					key: 'search-field',
					view: field => {
						const prompt = options.search?.label ?? 'Search saved words'
						const list = system
							.List<never>()
							.key('directory')
							.prop('selection', Array.fromOption(Option.fromUndefinedOr(options.selection.id)))
						const rows = [
							options.list.state.state === 'loading' &&
								(stash.searching || !stash.hideInitialPlaceholder) &&
								system.Progress<never>(),
							(options.list.state.state === 'stale' || options.list.state.state === 'failed') &&
								unavailable(system, options.list.state.text, 'Retry', options.list.state.retry),
							stash.queueEmpty && hosted(h, system, h.view.children(paneChildren(options.list.empty)))
						]
						const detail = Boolean.match(editor !== undefined, {
							onFalse: () => {
								if (options.detail?.state.state === 'loading') {
									return showNoteProgress && readingSkeleton(system, palettes[scheme].control)
								}
								if (options.detail?.state.state === 'failed') {
									return readingState(
										system,
										'doc.badge.exclamationmark',
										options.detail.state.text,
										options.detail.state.retry
									)
								}
								if (options.detail === undefined) return readingState(system, 'doc.text', 'Select a note')
								return documentView
									.column()
									.prop('modifiers', [{$type: 'textSelection', value: true}, ...handoff(stash)])
									.children(paneChildren(options.detail.content))
							},
							onTrue: () =>
								system
									.Column<never>()
									.prop('alignment', 'leading')
									.prop('modifiers', [
										{$type: 'padding', all: 16},
										{$type: 'frame', alignment: 'topLeading', maxHeight: 10_000, maxWidth: 10_000}
									])
									.children(paneChildren(editor?.body))
						})
						return h.view.style({flex: 1}).children(
							noteSplit(
								h,
								system,
								options.selection,
								(openDirectory: boolean) =>
									Boolean.match(openDirectory, {
										onFalse: () =>
											field
												.bind(
													stash.searchInput(
														list.prop('modifiers', field.modifiers(options.list.title, prompt)),
														'searchInput'
													),
													stash.searchText
												)
												.children(
													directoryFilters(system, stash),
													rows,
													stash.queueNotice === 'no-match' &&
														unavailable(system, 'No notes match', 'Clear filter', stash.clearFilters),
													directoryRows(h, system, stash, openDirectory)
												),
										onTrue: () =>
											stash
												.searchInput(
													system
														.Column<never>()
														.prop('spacing', 0)
														.prop('modifiers', field.modifiers(options.list.title, prompt, true, stash.searchText)),
													'searchInput'
												)
												.children(
													Boolean.match(stash.queueNotice === 'no-match', {
														onFalse: () =>
															list
																.prop('selection', Array.fromNullishOr(options.selection.id ?? stash.detail?.id))
																.prop('modifiers', [
																	{$type: 'listStyle', style: 'plain'},
																	{$type: 'tint', tint: {color: palettes[scheme].secondary, type: 'color'}}
																])
																.children(rows, directoryRows(h, system, stash, openDirectory, drawing.thumbnail)),
														onTrue: () => paneChildren(options.list.empty)
													}),
													openDirectoryFilters(system, stash)
												)
									}),
								detail,
								{
									detail: editor?.toolbar ?? options.detail?.toolbar,
									duoArtwork: MARK,
									list: listToolbar,
									showDetail: editor !== undefined
								}
							),
							systemConfirmation(system, sheet)
						)
					}
				})
				return h.view.style(styles.frame).children(
					pane,
					notice,
					updateBar(h, system),
					stash.report !== undefined &&
						system
							.Host<never>()
							.style({bottom: 12, left: 12, position: 'absolute', right: 12})
							.prop('matchContentsVertical', true)
							.children(
								system
									.Column<never>()
									.prop('modifiers', [
										{$type: 'padding', all: 12},
										{$type: 'background', style: {color: palettes[scheme].surface, type: 'color'}}
									])
									.children(
										systemText<never>(system, stash.report, 'callout'),
										system.Stack<never>().children(reportActions(h, stash, drawing))
									)
							)
				)
			},
			summary: (_h, text) => systemText<never>(system, text, 'body'),
			tags: (_h, stash, tags) =>
				system
					.Scroll<never>()
					.prop('axes', 'horizontal')
					.prop('modifiers', [
						{$type: 'scrollIndicators', visibility: 'hidden'},
						{$type: 'padding', top: 8}
					])
					.children(
						system.Stack<never>().children(
							Array.map(tags, entry =>
								stash.filter(
									system
										.Button<never>()
										.key(entry)
										.prop('label', entry)
										.prop('modifiers', [{$type: 'buttonStyle', style: 'glass'}, neutralTint]),
									'buttonPress',
									entry
								)
							)
						)
					),
			thumbnail: (h, path) =>
				path !== undefined &&
				pictures.Picture(h, {key: path, props: {height: 32, label: '', path, thumbnail: true, width: 32}})
		}
		return DetailScroll(host, {
			key: 'reading-place',
			view: memory =>
				Workspace<H, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>>(host, view, {
					...drawing,
					article: (h, note, body, image) => readingPane(system, note, memory, drawing.meta(h, note), body, image)
				})
		})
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
