import {Command, UiSchema} from '@effect/ui'
import {Native} from '@effect/ui-native'

import {Array, Boolean, Effect, Function, Number, Schema, pipe} from 'effect'

import {requireNativeModule} from 'expo'

import {NativeImage} from '@deslop/components/native/host'
import {nativeStyles} from '@deslop/components/native/theme'
import {Scheme, palettes} from '@deslop/components/styles'

import {ImageType} from '#notes/contract.ts'
import type {NoteId} from '#notes/contract.ts'
import {atDevice} from '#notes/shared.ts'

// The native module that holds the session and the draft for the app and its share extension, and reads what the share extension queued.
// oxlint-disable typescript/no-restricted-types -- Expo turns each native AsyncFunction into a Promise.
export const StashNative = requireNativeModule<{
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
export const Picture = Native.component({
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
export const Gallery = Native.component({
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
