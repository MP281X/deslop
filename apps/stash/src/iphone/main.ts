import 'react-native/Libraries/Core/setUpXHR'

import {Native, NativeApp} from '@effect/ui-native'

import {
	Array,
	Boolean,
	Effect,
	Function,
	Layer,
	Option,
	Predicate,
	Queue,
	Result,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {Router} from 'effect/ui'
import type {View} from 'effect/ui'
import {notificationAsync, NotificationFeedbackType} from 'expo-haptics'
import AppState from 'react-native/Libraries/AppState/AppState'
import Linking from 'react-native/Libraries/Linking/Linking'
import Share from 'react-native/Libraries/Share/Share'
import Dimensions from 'react-native/Libraries/Utilities/Dimensions'

import {deleteItem} from '@deslop/components/components'
import {isWide, paneChildren} from '@deslop/components/model'
import type {PaneLeaf, ToolbarAction, ToolbarMenuItem} from '@deslop/components/model'
import {updateBar} from '@deslop/components/native'
import {clipboardOffers, clipboardRevision} from '@deslop/components/native/clipboard'
import {nativeComponents} from '@deslop/components/native/components'
import {DetailScroll} from '@deslop/components/native/detail-scroll'
import {command, expoUi, hosted, systemConfirmation} from '@deslop/components/native/expo-ui'
import {gallery, pictureArticle} from '@deslop/components/native/gallery'
import {markdown} from '@deslop/components/native/markdown'
import {filterPills, noteRow, noteSplit, systemSheet, unavailable} from '@deslop/components/native/navigation'
import {recycled, systemText} from '@deslop/components/native/recycled'
import {NativeField} from '@deslop/components/native/search-binding'
import {NativeTheme, nativeStyles} from '@deslop/components/native/theme'
import {writingField} from '@deslop/components/native/writing-field'
import {hues, palettes} from '@deslop/components/styles'
import {nativeSession} from '@deslop/runtime/iphone/session'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {StashApp} from '#app'
import {Device, StashRoute, showsDetail} from '#reads'
import {Workspace} from '#view'
import type {StashUi} from '#view'

import {parseBody} from '#markdown/screen.ts'
import {StashNative, handoff, indexed} from '#media/view.ts'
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

function sourceItem(item: ToolbarMenuItem) {
	return String.startsWith(item.id, 'source-')
}

const App = StashApp(Native.vocabulary, (host, view) =>
	NativeTheme(host, scheme => {
		const styles = nativeStyles(scheme)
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
		const drawing: StashUi<H, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>> = {
			...components,
			body: (_h, _screen, raw) =>
				Result.match(parseBody(raw), {
					onFailure: () => systemText<never>(system, raw, 'body'),
					onSuccess: document => documentView.column().children(documentView.blocks(document.blocks))
				}),
			button: (_h, options) => options.press(system.Button<never>().prop('label', options.label), 'buttonPress'),
			denied: () => systemText<never>(system, 'Access denied', 'body'),
			header: Function.constUndefined,
			list: (h, _screen, rows, note) => h.view.children(rows, note),
			listBar: (_h, stash) => {
				const sources = pipe(
					stash.queueActions,
					Array.flatMap(action => action.menu ?? []),
					Array.filter(sourceItem)
				)
				return system
					.Scroll<never>()
					.prop('axes', 'horizontal')
					.children(
						system.Stack<never>().children(
							system
								.Menu<never>()
								.prop('systemImage', 'chevron.down')
								.prop('modifiers', [
									{$type: 'buttonStyle', style: 'bordered'},
									{$type: 'fixedSize', horizontal: true}
								])
								.prop(
									'label',
									pipe(
										sources,
										Array.findFirst(item => item.checked === true),
										Option.match({onNone: Function.constant('All sources'), onSome: item => item.label})
									)
								)
								.children(Array.map(sources, item => command<never>(system, item, stash.choose))),
							filterPills(system, stash.tags, stash.tag, stash.filter)
						)
					)
			},
			loadingNote: () => (!view.hideInitialPlaceholder || view.interactiveNote) && system.Progress<never>(),
			meta: (_h, note) =>
				system
					.Stack<never>()
					.children(
						systemText<never>(system, note.source, 'subheadline'),
						systemText<never>(system, note.saved, 'caption')
					),
			noteStatus: (_h, text, failed) =>
				Boolean.match(failed, {
					onFalse: () => systemText<never>(system, text, 'callout'),
					onTrue: () => unavailable(system, text)
				}),
			paragraph: (_h, text) => systemText<never>(system, text, 'body'),
			pictures: (h, note) => pictures.Gallery(h, {key: note.id, props: {paths: note.pictures}}),
			retry: (_h, stash, text) => unavailable(system, text, 'Retry', stash.retry),
			section: (h, title, child) => hosted(h, system, components.section(h, title, child)),
			sheet: (h, stash) => ({
				body: writingField(h, system, {
					autoFocus: true,
					input: stash.draftInput,
					key: 'draft',
					label: 'Write a note',
					maxLength: 20_000,
					value: stash.draft
				}),
				height: 0.8,
				toolbar: {actions: stash.composeActions, choose: stash.choose}
			}),
			stage: (h, stash, options, notice) => {
				const pane = NativeField(h, {
					key: 'search-field',
					view: field => {
						const notes = field
							.bind(
								stash.searchInput(
									system
										.List<never>()
										.prop('selection', Array.fromOption(Option.fromUndefinedOr(options.selection.id)))
										.prop('modifiers', field.modifiers(options.list.title, 'Search saved words')),
									'searchInput'
								),
								stash.searchText
							)
							.children(
								options.list.bottom,
								options.list.state.state === 'loading' &&
									(stash.searching || !stash.hideInitialPlaceholder) &&
									system.Progress<never>(),
								(options.list.state.state === 'stale' || options.list.state.state === 'failed') &&
									unavailable(system, options.list.state.text, 'Retry', options.list.state.retry),
								!stash.stale &&
									stash.queueNotice === 'no-match' &&
									unavailable(system, 'No notes match', 'Clear filter', stash.clearFilters),
								!stash.stale &&
									stash.queueNotice === 'failed' &&
									unavailable(system, 'Couldn’t load notes', 'Retry', stash.retry),
								stash.list.chart !== undefined && hosted(h, system, components.stacked(h, stash.list.chart)),
								recycled(
									h,
									system,
									Array.flatMap(stash.list.groups, group => group.rows),
									entry => entry.item.id,
									entry => {
										const remove = deleteItem(`delete:${entry.item.id}`, stash.pending)
										return noteRow<never>(
											h,
											system,
											entry.item,
											{...stash.selection, select: stash.openNativeNote},
											entry.logo,
											entry.picture !== undefined &&
												pictures.Picture(h, {
													key: entry.picture,
													props: {height: 52, label: '', path: entry.picture, thumbnail: true, width: 52}
												}),
											Boolean.match(stash.savedQueue, {
												onFalse: () => ({choose: stash.choose, items: [...entry.actions, remove], swipe: remove.id}),
												onTrue: Function.constUndefined
											})
										)
									}
								),
								stash.queueEmpty && hosted(h, system, h.view.children(paneChildren(options.list.empty)))
							)
						const detail = documentView
							.column()
							.prop('modifiers', [{$type: 'textSelection', value: true}, ...handoff(stash)])
							.children(
								options.detail?.state.state === 'loading' &&
									(!stash.hideInitialPlaceholder || stash.interactiveNote) &&
									system.Progress<never>(),
								(options.detail?.state.state === 'failed' || options.detail?.state.state === 'stale') &&
									unavailable(system, options.detail.state.text, 'Retry', options.detail.state.retry),
								options.detail !== undefined && paneChildren(options.detail.content)
							)

						const split = noteSplit(h, system, options.selection, notes, detail, {
							accent: palettes[scheme].accent.stash,
							detail: options.detail?.toolbar,
							list: listToolbar
						})
						return h.view.style({flex: 1}).children(
							split,
							systemConfirmation(system, options.sheet),
							options.sheet !== undefined &&
								options.sheet.confirmation === undefined &&
								system
									.Host<never>()
									.key('compose')
									.prop('seedColor', palettes[scheme].accent[hues.stash])
									.style({height: 1, width: 1})
									.children(systemSheet(system, options.sheet, paneChildren(options.sheet.body)))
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
				system.Stack<never>().children(
					Array.map(tags, entry =>
						stash.filter(
							system
								.Button<never>()
								.prop('label', `${entry.tag}  ${entry.count}`)
								.prop('modifiers', [{$type: 'buttonStyle', style: 'bordered'}]),
							'buttonPress',
							entry.tag
						)
					)
				),
			thumbnail: (h, path) =>
				system
					.Host<never>()
					.style({height: 52, width: 52})
					.children(pictures.Picture(h, {key: path, props: {height: 52, label: '', path, thumbnail: true, width: 52}}))
		}
		return DetailScroll(host, {
			key: 'reading-place',
			view: memory =>
				Workspace<H, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>>(host, view, {
					...drawing,
					article: (h, title, body, image, related) =>
						view.detail !== undefined &&
						pictureArticle(
							h,
							system,
							view.detail.id,
							memory,
							image,
							documentView
								.column()
								.prop('modifiers', [
									{$type: 'padding', all: 16},
									{$type: 'frame', maxWidth: 620},
									{$type: 'fixedSize', horizontal: false, vertical: true}
								])
								.children(drawing.meta(h, view.detail), systemText<never>(system, title, 'title'), body, related)
						)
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
