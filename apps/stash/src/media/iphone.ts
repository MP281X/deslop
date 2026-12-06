import {Effect, Function, Schema, Stream, pipe} from 'effect'

import {Component, Subscription, UiSchema} from 'effect/ui'
import {requireNativeModule} from 'expo'

import type {Refused} from '#reads'

import type {NoteId} from '#notes/contract.ts'
import {atDevice} from '#notes/shared.ts'

// The native module that holds the session for the app and its share extension, reads the clipboard and Stash's pictures, and hands over what the share extension queued.
// oxlint-disable typescript/no-restricted-types -- Expo turns each native AsyncFunction into a Promise.
export const StashNative = requireNativeModule<{
	clipboardMetadata: (classify: boolean, answered?: string) => Promise<unknown>
	image: (path: string) => Promise<{data: string; type: string}>
	paste: () => Promise<{image?: string; text?: string}>
	readSession: () => string | null
	retryShare: (id: string) => Promise<void>
	saveImage: (id: NoteId, data: string) => Promise<boolean>
	settleShares: () => Promise<readonly Refused[]>
	writeSession: (secret?: string) => void
}>('StashNative')
// oxlint-enable typescript/no-restricted-types

const ThumbnailMessage = UiSchema.TaggedEnum({Loaded: {source: Schema.String}})

// A note's picture, read through the session the app holds; until it arrives, and when it can't, the row keeps its glyph.
export const Thumbnail = Component.define({
	message: ThumbnailMessage,
	model: Schema.UndefinedOr(Schema.String),
	name: 'StashThumbnail',
	props: Schema.Struct({path: Schema.String}),
	restore: false
}).make({
	init: Function.constUndefined,
	parts: (_p, source) => ({source}),
	subscriptions: $ => [
		Subscription.make('picture', $.props.path, path =>
			pipe(
				atDevice('The picture could not be read.', () => StashNative.image(path)),
				Effect.map(image => ThumbnailMessage.Loaded({source: `data:${image.type};base64,${image.data}`})),
				Stream.fromEffect,
				Stream.catchTag('NotesError', () => Stream.empty)
			)
		)
	],
	update: {Loaded: ($, message) => $.set(message.source)}
})
