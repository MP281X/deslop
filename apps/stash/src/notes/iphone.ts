import {Native} from '@effect/ui-native'

import {Array, Boolean, Effect, Function, Option, Result, Schema, String, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {UiSchema} from 'effect/ui'
import type {Component} from 'effect/ui'

import type {PaneLeaf, SheetOptions} from '@deslop/components/model'
import {nativeComponents} from '@deslop/components/native/components'
import type {DetailScroll} from '@deslop/components/native/detail-scroll'
import {expoUi, neutralTint} from '@deslop/components/native/expo-ui'
import {gallery} from '@deslop/components/native/gallery'
import {unavailable} from '@deslop/components/native/navigation'
import {systemText} from '@deslop/components/native/recycled'
import {formField} from '@deslop/components/native/writing-field'
import {hues} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {Reader, StashScreen} from '#app'

import {ImageType} from './contract.ts'
import {atDevice} from './shared.ts'

import {noteBlocks} from '#markdown/iphone.ts'
import {parseBody} from '#markdown/screen.ts'
import {StashNative, readingPane, readingState} from '#media/iphone.ts'

const BLACK = {$type: 'background', style: {color: '#000000', type: 'color'}}
const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}

export const system = expoUi(expoUiPackage.version)
export type PhoneHost = Native.H<never>
export type PhoneLeaf = PaneLeaf<Native.NoTextInput<never>>

const document = noteBlocks(system)

export function components(scheme: Scheme) {
	return nativeComponents<never>({hue: hues.stash, scheme, system})
}

const pictureGallery = gallery(system, path =>
	pipe(
		atDevice('Picture unavailable', () => StashNative.image(path)),
		Effect.map(result => {
			if (!Schema.is(ImageType)(result.type)) return ''
			return `data:${result.type};base64,${result.data}`
		}),
		Effect.catchTag('NotesError', () => Effect.succeed(''))
	)
)

const PictureMessage = UiSchema.TaggedEnum({
	Close: {},
	Decoded: {path: Schema.String, uri: Schema.String},
	Open: {path: Schema.String},
	Selected: {path: Schema.String}
})
type PictureMessage = typeof PictureMessage.Type
type Selection = typeof Selection.Type
const Selection = Schema.Struct({selection: Schema.String})

// A note's pictures as a row of thumbnails; one opens a full-height viewer on black that pages through them all, and closes by swipe or its button.
const Pictures = Native.component({
	message: PictureMessage,
	model: Schema.Struct({open: Schema.Boolean, path: Schema.String}),
	name: 'NotePictures',
	props: Schema.Struct({paths: Schema.Array(Schema.String)})
}).make({
	init: $ => ({open: false, path: $.props.paths[0] ?? ''}),
	update: {
		Close: $ => $.evolve({open: false}),
		Decoded: $ => $.model,
		Open: ($, event) => $.evolve({open: true, path: event.path}),
		Selected: ($, event) => $.evolve({path: event.path})
	},
	view: (h, state) => {
		const total = h.props.paths.length
		const index = pipe(
			h.props.paths,
			Array.findFirstIndex(item => item === state.path),
			Option.getOrElse(Function.constant(0))
		)
		const thumbnails = system
			.Scroll<PictureMessage>()
			.prop('axes', 'horizontal')
			.prop('modifiers', [{$type: 'scrollIndicators', visibility: 'hidden'}])
			.children(
				system
					.Stack<PictureMessage>()
					.prop('spacing', 8)
					.children(
						Array.map(h.props.paths, (path, i) =>
							system
								.Button<PictureMessage>()
								.key(path)
								.prop('modifiers', [
									{$type: 'buttonStyle', style: 'plain'},
									{$type: 'accessibilityLabel', label: `Picture ${i + 1} of ${total}`}
								])
								.on('buttonPress', PictureMessage.Open({path}))
								.children(
									pictureGallery.Picture(h, {
										key: path,
										onEmit: event => event,
										props: {height: 120, label: `Picture ${i + 1} of ${total}`, path, thumbnail: true, width: 160}
									})
								)
						)
					)
			)
		const viewer = system
			.Sheet<PictureMessage>()
			.key('viewer')
			.prop('isPresented', state.open)
			.on('dismiss', PictureMessage.Close())
			.children(
				system
					.Overlay<PictureMessage>()
					.prop('modifiers', [
						BLACK,
						{$type: 'ignoreSafeArea', regions: 'all'},
						{$type: 'presentationDetents', detents: ['large']},
						{$type: 'preferredColorScheme', colorScheme: 'dark'}
					])
					.children(
						system
							.Tabs<PictureMessage>()
							.prop('selection', state.path)
							.prop('modifiers', [{$type: 'tabViewStyle', indexDisplayMode: 'never', type: 'page'}])
							.on('selectionChange', event => {
								if (Schema.is(Selection)(event)) return PictureMessage.Selected({path: event.selection})
								return undefined
							})
							.children(
								Array.map(h.props.paths, (path, i) =>
									system
										.Tab<PictureMessage>()
										.key(path)
										.prop('value', path)
										.children(
											system
												.Group<PictureMessage>()
												.children(
													Math.abs(i - index) <= 1 &&
														pictureGallery.Picture(h, {
															key: path,
															onEmit: event => event,
															props: {label: `Picture ${i + 1} of ${total}`, path, thumbnail: false}
														})
												)
										)
								)
							),
						system
							.Column<PictureMessage>()
							.prop('modifiers', [{$type: 'frame', alignment: 'top', maxHeight: 10_000, maxWidth: 10_000}])
							.children(
								system
									.Stack<PictureMessage>()
									.prop('modifiers', [{$type: 'padding', all: 12}])
									.children(
										system.Spacer<PictureMessage>(),
										system
											.Button<PictureMessage>()
											.prop('label', 'Close')
											.prop('systemImage', 'xmark')
											.prop('modifiers', [
												{$type: 'labelStyle', style: 'iconOnly'},
												{$type: 'buttonStyle', style: 'glass'},
												{$type: 'tint', tint: {hierarchical: 'primary', type: 'hierarchical'}}
											])
											.on('buttonPress', PictureMessage.Close())
									),
								system.Spacer<PictureMessage>(),
								Boolean.match(total > 1, {
									onFalse: Function.constUndefined,
									onTrue: () =>
										systemText<PictureMessage>(system, `${index + 1} of ${total}`, 'footnote').prop('modifiers', [
											{$type: 'font', textStyle: 'footnote'},
											{$type: 'padding', bottom: 16}
										])
								})
							)
					)
			)
		return system.Column<PictureMessage>().children(thumbnails, viewer)
	}
})

// An open note: its title, the source and day it was saved, the takeaway and pictures, then the body and tags.
export function NoteReader(
	h: PhoneHost,
	screen: StashScreen,
	memory: Component.Headless.Parts<typeof DetailScroll>,
	note: Reader,
	showProgress: boolean
): PhoneLeaf {
	if (note.denied) return readingState(system, 'lock', 'Access denied')
	const pictures = pipe(
		note.pictures,
		Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
		Option.map(paths => Pictures(h, {key: note.id, props: {paths}}))
	)
	const status = Option.map(Option.fromUndefinedOr(note.status), text =>
		Boolean.match(note.statusFailed, {
			onFalse: () => systemText<never>(system, text, 'callout'),
			onTrue: () => unavailable(system, text)
		})
	)
	const summary = pipe(
		note.summary,
		Option.liftPredicate(String.isNonEmpty),
		Option.map(text => systemText<never>(system, text, 'body'))
	)
	const details = [
		Option.map(Option.fromUndefinedOr(note.body), raw =>
			Result.match(parseBody(raw), {
				onFailure: () => systemText<never>(system, raw, 'body'),
				onSuccess: parsed => document.column().children(document.blocks(parsed.blocks))
			})
		),
		pipe(
			note,
			Option.liftPredicate(item => item.loading),
			Option.map(() => showProgress && system.Progress<never>())
		),
		Option.map(Option.fromUndefinedOr(note.retry), text => unavailable(system, text, 'Retry', screen.retry))
	]
	const labels = pipe(
		note,
		Option.liftPredicate(item => Array.isReadonlyArrayNonEmpty(item.tags)),
		Option.map(item =>
			system
				.Scroll<never>()
				.prop('axes', 'horizontal')
				.prop('modifiers', [
					{$type: 'scrollIndicators', visibility: 'hidden'},
					{$type: 'padding', top: 8}
				])
				.children(
					system.Stack<never>().children(
						Array.map(item.tags, entry =>
							screen.filter(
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
				)
		)
	)
	// The source and the day it was saved, under the title.
	const meta = systemText<never>(system, `${note.source} · ${note.saved}`, 'subheadline').prop('modifiers', [
		{$type: 'font', textStyle: 'subheadline'},
		SECONDARY
	])
	return readingPane(system, note, memory, meta, Array.getSomes([summary, pictures, status, ...details, labels]))
}

// The sheet that writes a note: the draft focused in a form, what saving says under it, and Cancel and Save in its bar above the keyboard.
export function ComposeSheet(h: PhoneHost, screen: StashScreen) {
	return {
		body: [
			system
				.Host<never>()
				.prop('matchContentsVertical', true)
				.children(
					formField(h, system, {
						autoFocus: true,
						input: screen.draftInput,
						key: 'draft',
						keyboardDismiss: true,
						label: 'Write a note',
						lines: 6,
						maxLength: 20_000,
						placeholder: 'Write a note',
						value: screen.draft
					})
				),
			Boolean.match(screen.pending, {
				onFalse: () =>
					screen.saveProblem !== undefined &&
					system
						.Stack<never>()
						.key('problem')
						.prop('spacing', 12)
						.children(
							systemText<never>(system, screen.saveProblem, 'callout'),
							system.Spacer<never>(),
							screen.save(
								system
									.Button<never>()
									.prop('label', screen.saveLabel)
									.prop('modifiers', [{$type: 'buttonStyle', style: 'bordered'}, neutralTint]),
								'buttonPress'
							)
						),
				onTrue: () =>
					system
						.Stack<never>()
						.key('saving')
						.prop('spacing', 8)
						.children(
							system.Progress<never>(),
							systemText<never>(system, screen.saveLabel, 'callout').prop('modifiers', [
								{$type: 'font', textStyle: 'callout'},
								SECONDARY
							])
						)
			})
		],
		dismiss: screen.dismiss,
		height: 0.5,
		label: 'New note',
		open: screen.composing,
		pending: screen.pending,
		toolbar: {actions: screen.composeActions, choose: screen.choose}
	} satisfies SheetOptions<PhoneLeaf>
}

// The problem a capture or an action reports, as the system's alert over the notes, with what can be done about it.
export function NoteReport(screen: StashScreen) {
	if (screen.report === undefined) return undefined
	return system
		.Host<never>()
		.key('report')
		.style({height: 1, left: 0, position: 'absolute', top: 0, width: 1})
		.children(
			system
				.Alert<never>()
				.prop('isPresented', true)
				.prop('title', screen.report)
				.children(
					system.Slot<never>().prop('name', 'trigger').children(system.Text<never>().prop('text', ' ')),
					system
						.Slot<never>()
						.prop('name', 'actions')
						.children(
							screen.canRetryPaste && screen.retryPaste(system.Button<never>().prop('label', 'Retry'), 'buttonPress'),
							screen.dismissProblem(
								system.Button<never>().prop('buttonRole', 'cancel').prop('label', 'Dismiss'),
								'buttonPress'
							)
						)
				)
		)
}
