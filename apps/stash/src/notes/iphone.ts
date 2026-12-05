import type {Native} from '@effect/ui-native'

import {Array, Boolean, Effect, Option, Result, Schema, String, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import type {Component, View} from 'effect/ui'

import type {Components} from '@deslop/components/components'
import type {PaneLeaf} from '@deslop/components/model'
import {nativeComponents} from '@deslop/components/native/components'
import type {DetailScroll} from '@deslop/components/native/detail-scroll'
import {expoUi, neutralTint} from '@deslop/components/native/expo-ui'
import {gallery} from '@deslop/components/native/gallery'
import {markdown} from '@deslop/components/native/markdown'
import {unavailable} from '@deslop/components/native/navigation'
import {systemText} from '@deslop/components/native/recycled'
import {formField} from '@deslop/components/native/writing-field'
import {hues} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {Reader, StashScreen} from '#app'

import {ImageType} from './contract.ts'
import {atDevice, isWebLink} from './shared.ts'

import {parseBody} from '#markdown/screen.ts'
import {StashNative, readingPane, readingState} from '#media/iphone.ts'

export const system = expoUi(expoUiPackage.version)
export type PhoneHost = Native.H<never>
export type PhoneLeaf = PaneLeaf<Native.NoTextInput<never>>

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
export const documentView = markdown(system, isWebLink)

export function components(scheme: Scheme) {
	return nativeComponents<never>({hue: hues.stash, scheme, system})
}

// An open note: the original clipping, source and time, title, takeaway, body and tags.
export function NoteReader(
	h: PhoneHost,
	screen: StashScreen,
	memory: Component.Headless.Parts<typeof DetailScroll>,
	note: Reader,
	showProgress: boolean
): PhoneLeaf {
	if (note.denied) return readingState(system, 'doc.badge.exclamationmark', 'Access denied')
	const clipping = pipe(
		note,
		Option.liftPredicate(item => Array.isReadonlyArrayNonEmpty(item.pictures)),
		Option.map(item => pictures.Gallery(h, {key: item.id, props: {paths: item.pictures}})),
		Option.getOrUndefined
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
				onSuccess: document => documentView.column().children(documentView.blocks(document.blocks))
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
	// The source and day it was saved.
	const meta = system
		.Stack<never>()
		.prop('spacing', 8)
		.prop('modifiers', [{$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}])
		.children(systemText<never>(system, note.source, 'caption'), systemText<never>(system, note.saved, 'caption'))
	return readingPane(system, note, memory, meta, Array.getSomes([status, summary, ...details, labels]), clipping)
}

// The sheet that writes a note.
export function ComposeSheet(h: PhoneHost, screen: StashScreen) {
	return {
		body: system
			.Host<never>()
			.prop('matchContentsVertical', true)
			.children(
				formField(h, system, {
					autoFocus: true,
					input: screen.draftInput,
					key: 'draft',
					label: 'Write a note',
					lines: 4,
					maxLength: 20_000,
					placeholder: 'Write a note',
					value: screen.draft
				})
			),
		toolbar: {
			actions: Array.map(screen.composeActions, action => {
				if (action.id === 'compose-cancel') return {...action, label: 'Close'}
				return action
			}),
			choose: screen.choose
		}
	}
}

// The problem a capture or an action reports, over the notes, with what can be done about it.
export function NoteReport(
	h: PhoneHost,
	screen: StashScreen,
	ui: Components<PhoneHost, PhoneLeaf, View.Content<never>>,
	surface: string
) {
	return (
		screen.report !== undefined &&
		system
			.Host<never>()
			.style({bottom: 12, left: 12, position: 'absolute', right: 12})
			.prop('matchContentsVertical', true)
			.children(
				system
					.Column<never>()
					.prop('modifiers', [
						{$type: 'padding', all: 12},
						{$type: 'background', style: {color: surface, type: 'color'}}
					])
					.children(
						systemText<never>(system, screen.report, 'callout'),
						system
							.Stack<never>()
							.children(
								screen.canRetryPaste && ui.button(h, {label: 'Retry', press: screen.retryPaste}),
								ui.button(h, {label: 'Dismiss', press: screen.dismissProblem})
							)
					)
			)
	)
}
