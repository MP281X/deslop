import {Command, Component, UiSchema} from '@effect/ui'
import {Native} from '@effect/ui-native'

import {Array, Boolean, Effect, Function, Number, Option, Record, Schema, pipe} from 'effect'

import {Dimensions} from 'react-native'

import type {DetailScroll} from './detail-scroll.ts'
import type {ExpoUi} from './expo-ui.ts'
import {systemText} from './recycled.ts'

const PictureMessage = UiSchema.TaggedEnum({Loaded: {uri: Schema.String}, Retry: {}})
const PageLoaded = UiSchema.TaggedEnum({Decoded: {path: Schema.String, uri: Schema.String}})
type PageSize = typeof PageSize.Type
const PageSize = Schema.Struct({height: Schema.Finite, width: Schema.Finite, x: Schema.Finite})
type PageBounds = typeof PageBounds.Type
const PageBounds = Schema.Struct({onGeometryChange: PageSize})
const GalleryMessage = UiSchema.TaggedEnum({
	Decoded: {path: Schema.String, uri: Schema.String},
	Selected: {path: Schema.String},
	Sized: PageSize.fields
})
type Selection = typeof Selection.Type
const Selection = Schema.Struct({selection: Schema.String})

type Bounds = typeof Bounds.Type
const Bounds = Schema.Struct({onGeometryChange: Schema.Struct({width: Schema.Finite})})
const WidthMessage = UiSchema.TaggedEnum({Sized: {width: Schema.Finite}})

const ArticleWidth = Component.define({
	message: WidthMessage,
	model: Schema.Finite,
	name: 'ArticleWidth',
	restore: false
}).make({
	init: Function.constant(0),
	parts: (p, width) => ({
		measure: p.part(el =>
			el.on('globalEvent', event => {
				if (!Schema.is(Bounds)(event)) return undefined
				const next = Number.round(event.onGeometryChange.width, 0)
				if (next <= 0 || width === next) return undefined
				return WidthMessage.Sized({width: next})
			})
		),
		width
	}),
	update: {Sized: ($, event) => $.set(event.width)}
})

// The detail column grows to the whole display when the system hides the sidebar.
export function pictureArticle(
	h: Native.H<never>,
	ui: ExpoUi,
	id: string,
	memory: Component.Headless.Parts<typeof DetailScroll>,
	picture: Native.NoTextInput<never>,
	copy: Exclude<Native.NoTextInput<never>, readonly unknown[]>
) {
	return ArticleWidth(h, {
		view: pane => {
			const wide = pane.width >= 660 && picture !== undefined
			const width = Boolean.match(wide, {onFalse: () => pane.width, onTrue: () => pane.width / 2})
			const band = ui
				.Column<never>()
				.prop('modifiers', [
					{$type: 'frame', width},
					{
						$type: 'containerRelativeFrame',
						axes: 'vertical',
						count: 5,
						spacing: 0,
						span: Boolean.match(wide, {onFalse: Function.constant(3), onTrue: Function.constant(5)})
					}
				])
				.children(picture)
			const text = ui
				.Column<never>()
				.prop('modifiers', [{$type: 'frame', width}])
				.children(copy)
			return ui.Layer<never>().children(
				pane.measure(
					ui
						.Spacer<never>()
						.prop('modifiers', [{$type: 'frame', maxHeight: 10_000, maxWidth: 10_000}, {$type: 'onGeometryChange'}])
				),
				ui
					.Slot<never>()
					.prop('name', 'content')
					.children(
						pane.width > 0 &&
							memory
								.watch(
									ui
										.Scroll<never>()
										.key(id)
										.prop('modifiers', [{$type: 'scrollClipDisabled', disabled: true}, ...memory.modifiers(id)]),
									id,
									true
								)
								.children(
									Boolean.match(wide, {
										onFalse: () =>
											ui
												.Column<never>()
												.prop('spacing', 0)
												.children(picture !== undefined && band, text),
										onTrue: () => ui.Stack<never>().prop('alignment', 'top').prop('spacing', 0).children(band, text)
									})
								)
					)
			)
		}
	})
}

export function gallery(system: ExpoUi, image: (path: string) => Effect.Effect<string>) {
	const load = Command.make('Native/LoadPicture', {args: {path: Schema.String}}, request =>
		Effect.map(image(request.path), uri => PictureMessage.Loaded({uri}))
	)
	const Picture = Native.component({
		events: PageLoaded,
		message: PictureMessage,
		model: Schema.UndefinedOr(Schema.String),
		name: 'NativePicture',
		props: Schema.Struct({
			height: Schema.optionalKey(Schema.Finite),
			label: Schema.String,
			path: Schema.String,
			thumbnail: Schema.Boolean,
			width: Schema.optionalKey(Schema.Finite)
		})
	}).make({
		init: $ => $.set(undefined).run(load.make({path: $.props.path})),
		update: {
			Loaded: ($, input) => {
				if ($.props.thumbnail) return $.set(input.uri)
				return $.set(input.uri).emit(PageLoaded.Decoded({path: $.props.path, uri: input.uri}))
			},
			Retry: $ => $.set(undefined).run(load.make({path: $.props.path}))
		},
		view: (h, uri) => {
			const frame = Boolean.match(h.props.thumbnail, {
				onFalse: () => ({$type: 'containerRelativeFrame', axes: 'both'}),
				onTrue: () => ({$type: 'frame', height: h.props.height, width: h.props.width})
			})
			if (uri === undefined) return system.Progress<never>().prop('modifiers', [frame])
			if (uri === '') {
				return system
					.Button<typeof PictureMessage.Type>()
					.prop('label', 'Retry picture')
					.on('buttonPress', PictureMessage.Retry())
			}
			const fill = {$type: 'aspectRatio', contentMode: 'fill'}
			if (h.props.thumbnail) {
				return system.sourceImage<never>(uri, [fill, frame, {$type: 'clipped'}, {$type: 'cornerRadius', radius: 8}])
			}
			return system.sourceImage<never>(uri, [
				{$type: 'aspectRatio', contentMode: 'fit'},
				{$type: 'accessibilityLabel', label: h.props.label}
			])
		}
	})
	return {
		Gallery: Native.component({
			message: GalleryMessage,
			model: Schema.Struct({
				...PageSize.fields,
				images: Schema.Record(Schema.String, Schema.String),
				path: Schema.String
			}),
			name: 'NativeGallery',
			props: Schema.Struct({paths: Schema.Array(Schema.String)})
		}).make({
			init: $ => ({height: 0, images: {}, path: $.props.paths[0] ?? '', width: 0, x: 0}),
			update: {
				Decoded: ($, event) => $.evolve({images: {...$.model.images, [event.path]: event.uri}}),
				Selected: ($, event) => {
					const index = pipe(
						$.props.paths,
						Array.findFirstIndex(item => item === event.path),
						Option.getOrElse(Function.constant(0))
					)
					const neighbors = pipe($.props.paths, Array.drop(Number.max(0, index - 1)), Array.take(3))
					return $.evolve({
						images: Record.filter($.model.images, (_, key) => Array.contains(neighbors, key)),
						path: event.path
					})
				},
				Sized: ($, event) => $.evolve({height: event.height, width: event.width, x: event.x})
			},
			view: (h, state) => {
				const index = pipe(
					h.props.paths,
					Array.findFirstIndex(item => item === state.path),
					Option.getOrElse(Function.constant(0))
				)
				const current = h.props.paths[index] ?? ''
				// Extend only to the adjoining window edge, not into another column.
				const bleed = pipe(
					[Dimensions.get('window').width - state.x - state.width, -state.x],
					Array.findFirst(distance => Math.abs(distance) > 1 && Math.abs(distance) < state.width / 3),
					Option.getOrElse(Function.constant(0))
				)
				return system.Column<typeof GalleryMessage.Type>().children(
					system.Underlay<typeof GalleryMessage.Type>().children(
						system
							.Slot<typeof GalleryMessage.Type>()
							.prop('name', 'content')
							.children(
								state.width > 0 &&
									state.images[current] !== undefined &&
									system.sourceImage<typeof GalleryMessage.Type>(state.images[current], [
										{$type: 'aspectRatio', contentMode: 'fill'},
										{$type: 'frame', height: state.height, width: state.width + Math.abs(bleed)},
										{$type: 'blur', radius: 20},
										{$type: 'clipped'},
										{$type: 'frame', height: state.height, width: state.width},
										{$type: 'offset', x: bleed / 2},
										{$type: 'accessibilityHidden', hidden: true}
									])
							),
						system
							.Tabs<typeof GalleryMessage.Type>()
							.prop('selection', current)
							.prop('modifiers', [
								{$type: 'tabViewStyle', indexDisplayMode: 'never', type: 'page'},
								{$type: 'onGeometryChange'}
							])
							.on('globalEvent', event => {
								if (!Schema.is(PageBounds)(event)) return undefined
								if (
									event.onGeometryChange.width === state.width &&
									event.onGeometryChange.height === state.height &&
									event.onGeometryChange.x === state.x
								) {
									return undefined
								}
								return GalleryMessage.Sized(event.onGeometryChange)
							})
							.on('selectionChange', event => {
								if (Schema.is(Selection)(event)) return GalleryMessage.Selected({path: event.selection})
								return undefined
							})
							.children(
								Array.map(h.props.paths, (item, i) =>
									system
										.Tab<typeof GalleryMessage.Type>()
										.key(item)
										.prop('value', item)
										.children(
											system
												.Group<typeof GalleryMessage.Type>()
												.children(
													Math.abs(i - index) <= 1 &&
														Picture(h, {
															key: item,
															onEmit: event => event,
															props: {
																label: `Picture ${i + 1} of ${h.props.paths.length}`,
																path: item,
																thumbnail: false
															}
														})
												)
										)
								)
							)
					),
					h.props.paths.length > 1 &&
						systemText<typeof GalleryMessage.Type>(system, `${index + 1} / ${h.props.paths.length}`, 'caption')
				)
			}
		}),
		Picture
	}
}
