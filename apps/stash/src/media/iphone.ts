import {Effect, Function, Option, Schema, Stream} from 'effect'

import {Component, Subscription, UiSchema} from 'effect/ui'
import {requireNativeModule} from 'expo'

import type {Refused} from '#reads'

import type {NoteId} from '#notes/contract.ts'
import {atDevice} from '#notes/shared.ts'

// The native module that holds the session for the app and its share extension, reads the clipboard and Stash's pictures, and hands over what the share extension queued.
export declare type StashNativeModule = {
	clipboardMetadata: (classify: boolean, answered?: string) => PromiseLike<unknown>
	image: (path: string) => PromiseLike<{data: string; type: string}>
	paste: () => PromiseLike<{image?: string; text?: string}>
	readSession: () => string | null
	retryShare: (id: string) => PromiseLike<void>
	saveImage: (id: NoteId, data: string) => PromiseLike<boolean>
	settleShares: () => PromiseLike<readonly Refused[]>
	writeSession: (secret?: string) => void
}

export const StashNative = requireNativeModule<StashNativeModule>('StashNative')

const ThumbnailMessage = UiSchema.TaggedEnum({Loaded: {source: Schema.String}})

// A note's picture, read through the session the app holds; until it arrives, and when it can't, the row keeps its glyph.
export const Thumbnail = Component.define({
	message: ThumbnailMessage,
	model: Schema.OptionFromUndefinedOr(Schema.String),
	name: 'StashThumbnail',
	props: Schema.Struct({path: Schema.String}),
	restore: false
}).make({
	init: Function.constant(Option.none<string>()),
	parts: (_p, source) => ({source}),
	subscriptions: $ => [
		Subscription.make('picture', $.props.path, path =>
			atDevice('The picture could not be read.', () => StashNative.image(path)).pipe(
				Effect.map(image => ThumbnailMessage.Loaded({source: `data:${image.type};base64,${image.data}`})),
				Stream.fromEffect,
				Stream.catchTag('NotesError', () => Stream.empty)
			)
		)
	],
	update: {Loaded: ($, message) => $.set(Option.some(message.source))}
})
