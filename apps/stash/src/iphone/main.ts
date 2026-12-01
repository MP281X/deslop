import 'react-native/Libraries/Core/setUpXHR'

import {Command, Router, UiSchema} from '@effect/ui'
import type {View} from '@effect/ui'
import {Native, NativeApp} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'
import type {Markdown} from '@effect/ui/html'

import {
	Array,
	Boolean,
	Effect,
	Function,
	Layer,
	Match,
	Number,
	Option,
	Queue,
	Result,
	Schema,
	Stream,
	pipe
} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {requireNativeModule} from 'expo'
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
import {NativeImage} from '@deslop/components/native/host'
import {NativeTheme, nativeStyles} from '@deslop/components/native/theme'
import {Scheme, hues, palettes} from '@deslop/components/styles'
import {nativeSession} from '@deslop/runtime/iphone/session'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {StashApp} from '#app'
import type {StashScreen} from '#app'
import {Device, StashRoute, layerStash, showsDetail} from '#reads'
import {Workspace} from '#view'
import type {StashUi} from '#view'

import {ImageType} from '#notes/contract.ts'
import type {NoteId, TagName, NotesError} from '#notes/contract.ts'
import {parseBody} from '#notes/screen.ts'
import {Clipboard, atDevice, copiedLink, isWebLink} from '#notes/shared.ts'
import {reportActions} from '#notes/view.ts'

type H = Native.H<never>
type Content = Exclude<Native.NoTextInput<never>, readonly unknown[]>
type Inline = Native.TextElement<never, never, Native.TextEvents, 'text'> | string

// The native module that holds the session and the draft for the app and its share extension, and reads what the share extension queued.
// oxlint-disable typescript/no-restricted-types -- Expo turns each native AsyncFunction into a Promise.
const StashNative = requireNativeModule<{
	clipboardMetadata: (classify: boolean, answered?: string) => Promise<unknown>
	image: (path: string) => Promise<{data: string; type: string}>
	paste: () => Promise<{image?: string; text?: string}>
	readDraft: () => string
	readSession: () => string | null
	saveImage: (id: NoteId, data: string) => Promise<void>
	settleShares: () => Promise<readonly string[]>
	writeDraft: (text: string) => void
	writeSession: (secret?: string) => void
}>('StashNative')
// oxlint-enable typescript/no-restricted-types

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

const PictureMessage = UiSchema.TaggedEnum({Loaded: {uri: Schema.String}, Retry: {}})
const load = Command.make('Stash/LoadPicture', {args: {path: Schema.String}}, request =>
	pipe(
		atDevice('Picture unavailable', () => StashNative.image(request.path)),
		Effect.map(result => {
			if (!Schema.is(ImageType)(result.type)) return ''
			return `data:${result.type};base64,${result.data}`
		}),
		Effect.catchTag('NotesError', () => Effect.succeed('')),
		Effect.map(uri => PictureMessage.Loaded({uri}))
	)
)

// A note's picture, from the native module that holds the session: a page of the gallery, or the small one at a row's trailing edge, which shows its place until it arrives and keeps it when it cannot.
const Picture = Native.component({
	message: PictureMessage,
	model: Schema.UndefinedOr(Schema.String),
	name: 'StashPicture',
	props: Schema.Struct({
		height: Schema.Finite,
		label: Schema.String,
		path: Schema.String,
		scheme: Scheme,
		thumbnail: Schema.Boolean,
		width: Schema.Finite
	})
}).make({
	init: $ => $.set(undefined).run(load.make({path: $.props.path})),
	update: {Loaded: ($, input) => $.set(input.uri), Retry: $ => $.set(undefined).run(load.make({path: $.props.path}))},
	view: (h, uri) => {
		const palette = palettes[h.props.scheme]
		const style = {
			borderRadius: Boolean.match(h.props.thumbnail, {onFalse: Function.constant(0), onTrue: Function.constant(12)}),
			height: h.props.height,
			width: h.props.width
		}
		if (uri === undefined || (uri === '' && h.props.thumbnail)) {
			return h.view.style({
				...style,
				backgroundColor: Boolean.match(h.props.thumbnail, {
					onFalse: Function.constant(palette.surface),
					onTrue: Function.constant(palette.raised)
				})
			})
		}
		if (uri === '') {
			return h.text
				.style({...nativeStyles(h.props.scheme).line, ...style})
				.on('press', PictureMessage.Retry())
				.children('Picture unavailable. Tap to retry.')
		}
		return NativeImage<never>()
			.style(style)
			.prop('accessibilityLabel', h.props.label)
			.prop('accessible', !h.props.thumbnail)
			.prop(
				'resizeMode',
				Boolean.match(h.props.thumbnail, {onFalse: Function.constant('contain'), onTrue: Function.constant('cover')})
			)
			.prop('source', [{uri}])
	}
})

const GalleryMessage = UiSchema.TaggedEnum({Measured: {width: Schema.Finite}, Scrolled: {x: Schema.Finite}})
const Gallery = Native.component({
	message: GalleryMessage,
	model: Schema.Struct({page: Schema.Int, width: Schema.Finite}),
	name: 'StashGallery',
	props: Schema.Struct({paths: Schema.Array(Schema.String), scheme: Scheme})
}).make({
	init: () => ({page: 0, width: 0}),
	update: {
		Measured: ($, input) => {
			if ($.model.width === input.width) return $.model
			return $.evolve({page: 0, width: input.width})
		},
		Scrolled: ($, input) => {
			const page = pipe(
				input.x / $.model.width,
				Number.round(0),
				Number.clamp({maximum: $.props.paths.length - 1, minimum: 0})
			)
			if (page === $.model.page) return $.model
			return $.evolve({page})
		}
	},
	view: (h, model) =>
		h.view
			.on('layout', event => GalleryMessage.Measured({width: event.layout.width}))
			.children(
				model.width > 0 &&
					h.scroll
						.key(`${model.width}`)
						.style({height: 304})
						.prop('horizontal', true)
						.prop('pagingEnabled', true)
						.prop('showsHorizontalScrollIndicator', false)
						.on('scroll', event => GalleryMessage.Scrolled({x: event.x}))
						.children(
							Array.map(h.props.paths, (path, index) => {
								if (index < model.page - 1 || index > model.page + 1) {
									return h.view.key(path).style({height: 304, width: model.width})
								}
								return Picture(h, {
									key: path,
									props: {
										height: 304,
										label: `Picture ${index + 1} of ${h.props.paths.length}`,
										path,
										scheme: h.props.scheme,
										thumbnail: false,
										width: model.width
									}
								})
							})
						),
				h.props.paths.length > 1 &&
					h.text
						.style({...nativeStyles(h.props.scheme).line, alignSelf: 'center', fontVariant: ['tabular-nums']})
						.children(`${model.page + 1} / ${h.props.paths.length}`)
			)
})

function inline(h: H, screen: StashScreen, nodes: readonly Markdown.Inline[]): readonly Inline[] {
	return Array.map(nodes, item =>
		Match.valueTags(item, {
			Emphasis: node => h.text.style({fontStyle: 'italic'}).children(inline(h, screen, node.content)),
			HardBreak: Function.constant('\n'),
			Image: node => node.alt,
			InlineCode: node => h.text.style({fontFamily: 'ui-monospace'}).children(node.value),
			Link: node => {
				const text = h.text.children(inline(h, screen, node.content))
				if (!isWebLink(node.url)) return text
				return screen.openLink(
					text.prop('accessibilityRole', 'link').style({textDecorationLine: 'underline'}),
					'press',
					node.url
				)
			},
			Strikethrough: node =>
				h.text.style({textDecorationLine: 'line-through'}).children(inline(h, screen, node.content)),
			Strong: node => h.text.style({fontWeight: '600'}).children(inline(h, screen, node.content)),
			Text: node => node.value
		})
	)
}

function table(h: H, screen: StashScreen, scheme: Scheme, node: Markdown.Table, key: string) {
	const styles = nativeStyles(scheme)
	return h.view
		.key(key)
		.style({gap: 6})
		.children(
			Array.map([node.headerRow, ...node.bodyRows], (row, rowIndex) =>
				h.view
					.key(`${rowIndex}`)
					.style({flexDirection: 'row', gap: 8})
					.children(
						Array.map(row.cells, (cell, column) =>
							h.text
								.key(`${column}`)
								.style({
									...styles.body,
									flex: 1,
									fontWeight: Boolean.match(rowIndex === 0, {
										onFalse: Function.constant('400' as const),
										onTrue: Function.constant('600' as const)
									})
								})
								.children(inline(h, screen, cell.content))
						)
					)
			)
		)
}

function blocks(h: H, screen: StashScreen, scheme: Scheme, nodes: readonly Markdown.Block[]): readonly Content[] {
	const styles = nativeStyles(scheme)
	function nested(content: readonly Markdown.Block[], key: string) {
		return h.view
			.key(key)
			.style({gap: 8, paddingLeft: 12})
			.children(blocks(h, screen, scheme, content))
	}

	function list(node: Markdown.List, key: string) {
		return h.view
			.key(key)
			.style({gap: 8})
			.children(
				Array.map(node.items, (item, position) =>
					h.view
						.key(`${position}`)
						.style({flexDirection: 'row', gap: 8})
						.children(
							h.text
								.style(styles.line)
								.children(
									Boolean.match(node.isOrdered, {
										onFalse: Function.constant('•'),
										onTrue: () => `${Option.getOrElse(node.startNumber, Function.constant(1)) + position}.`
									})
								),
							h.view.style({flex: 1, gap: 6}).children(blocks(h, screen, scheme, item.blocks))
						)
				)
			)
	}
	return Array.map(nodes, (item, index) => {
		const key = `${index}`
		return Match.valueTags(item, {
			Blockquote: node => nested(node.blocks, key),
			CodeBlock: node =>
				h.text
					.key(key)
					.style({...styles.body, fontFamily: 'ui-monospace'})
					.prop('selectable', true)
					.children(node.value),
			Heading: node =>
				h.text
					.key(key)
					.style(styles.heading)
					.children(inline(h, screen, node.content)),
			Island: node => nested(node.blocks, key),
			List: node => list(node, key),
			Paragraph: node =>
				h.text
					.key(key)
					.style(styles.body)
					.prop('selectable', true)
					.children(inline(h, screen, node.content)),
			Table: node => table(h, screen, scheme, node, key),
			ThematicBreak: () => h.view.key(key).style({height: 8})
		})
	})
}

function body(h: H, screen: StashScreen, scheme: Scheme, raw: string) {
	return Result.match(parseBody(raw), {
		onFailure: () => h.text.style(nativeStyles(scheme).body).prop('selectable', true).children(raw),
		onSuccess: document => h.view.style({gap: 12}).children(blocks(h, screen, scheme, document.blocks))
	})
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

function report(
	h: H,
	screen: StashScreen,
	scheme: Scheme,
	components: Pick<ReturnType<typeof nativeComponents<never>>, 'button'>
) {
	if (screen.report === undefined) return undefined
	return h.view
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
		.children(h.text.style(nativeStyles(scheme).body).children(screen.report), reportActions(h, screen, components))
}

// The tags in a capsule floating over the foot of the list, in thumb's reach: opaque, with a hairline, scrolling sideways through every tag.
function TagBar(h: H, screen: StashScreen, scheme: Scheme) {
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
					Array.map(screen.tags, entry => TagChip(h, screen, scheme, {label: entry.tag, tag: entry.tag}).key(entry.tag))
				)
		)
}

const system = expoUi(expoUiPackage.version)

const App = StashApp(Native.vocabulary, (host, view) =>
	NativeTheme(host, scheme => {
		const styles = nativeStyles(scheme)
		const components = nativeComponents<never>({hue: hues.stash, scheme, system})
		const drawing: StashUi<H, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>> = {
			...components,
			body: (h, screen, raw) => body(h, screen, scheme, raw),
			denied: h => h.text.style(styles.line).children('Access denied'),
			header: Function.constUndefined,
			list: (h, _screen, rows, note) => h.view.children(rows, note),
			listBar: (h, screen) => TagBar(h, screen, scheme),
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
				h.view
					.style(styles.frame)
					.children(
						ListDetail<never, never>(h, options, scheme, system, {scrollRows: true}),
						notice,
						report(h, screen, scheme, components)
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
