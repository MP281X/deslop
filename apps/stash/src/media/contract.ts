import {Effect, Schema, pipe} from 'effect'

import {DurationFromSeconds} from '@deslop/runtime/shared/time'

export class MediaError extends Schema.TaggedError<MediaError, {readonly brand: unique symbol}>()('MediaError', {
	cause: Schema.OptionFromOptional(Schema.Defect()).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	message: Schema.String,
	// Refused: Gateway refused the person's request, such as for a missing key, so every later request would be refused too. Budget: the note's own allowance ran out, whether a tool's deadline or output cap, its folder or its hour.
	reason: Schema.OptionFromOptional(Schema.Literals(['Refused', 'Budget', 'Unconfirmed']))
}) {}

// Gateway's refusal, whose message tells the person what to do.
export type Refusal = typeof Refusal.Type
export const Refusal = Schema.fromJsonString(
	Schema.Struct({error: Schema.Struct({message: Schema.Trim.check(Schema.isMinLength(1))})})
)

export class Comment extends Schema.Class<Comment, {readonly brand: unique symbol}>('stash/Comment')({
	author: Schema.OptionFromOptionalNullOr(Schema.String),
	author_is_uploader: Schema.OptionFromOptionalNullOr(Schema.Boolean),
	is_pinned: Schema.OptionFromOptionalNullOr(Schema.Boolean),
	like_count: Schema.OptionFromOptionalNullOr(Schema.Finite),
	parent: Schema.OptionFromOptionalNullOr(Schema.String),
	text: Schema.String
}) {}

// Caption records are opaque to Stash; yt-dlp downloads their supported formats.
export class MediaMetadata extends Schema.Class<MediaMetadata, {readonly brand: unique symbol}>('stash/MediaMetadata')({
	_type: Schema.OptionFromOptionalKey(Schema.String),
	automatic_captions: Schema.OptionFromOptionalNullOr(Schema.Record(Schema.String, Schema.Array(Schema.JsonObject))),
	chapters: Schema.OptionFromOptionalNullOr(
		Schema.Array(Schema.Struct({start_time: DurationFromSeconds, title: Schema.String}))
	),
	comments: Schema.OptionFromOptionalNullOr(Schema.Array(Comment)),
	description: Schema.OptionFromOptionalNullOr(Schema.String),
	duration: Schema.OptionFromOptionalNullOr(DurationFromSeconds),
	language: Schema.OptionFromOptionalNullOr(Schema.String),
	subtitles: Schema.OptionFromOptionalNullOr(Schema.Record(Schema.String, Schema.Array(Schema.JsonObject))),
	title: Schema.String,
	upload_date: Schema.OptionFromOptionalNullOr(Schema.String),
	uploader: Schema.OptionFromOptionalNullOr(Schema.String)
}) {}

// What one note's media work may spend: every call stops at the deadline, and its tools write only into the folder, whose size is bounded while they run.
export class MediaBudget extends Schema.Class<MediaBudget, {readonly brand: unique symbol}>('stash/MediaBudget')({
	deadline: Schema.DateTimeUtc,
	directory: Schema.String
}) {}

export class Still extends Schema.Class<Still, {readonly brand: unique symbol}>('stash/Still')({
	bytes: Schema.Uint8Array,
	seconds: DurationFromSeconds
}) {}

export class Probe extends Schema.Class<Probe, {readonly brand: unique symbol}>('stash/Probe')({
	format: Schema.OptionFromOptionalKey(
		Schema.Struct({
			duration: Schema.OptionFromOptionalKey(pipe(Schema.FiniteFromString, Schema.decodeTo(DurationFromSeconds)))
		})
	),
	streams: Schema.Array(Schema.Struct({codec_type: Schema.String, index: Schema.Int}))
}) {}

// TikTok's creator-caption JSON is not convertible by FFmpeg.
export class CreatorCaptions extends Schema.Class<CreatorCaptions, {readonly brand: unique symbol}>(
	'stash/CreatorCaptions'
)({utterances: Schema.Array(Schema.Struct({start_time: Schema.DurationFromMillis, text: Schema.String}))}) {}

export type Transcript = typeof Transcript.Type
export const Transcript = Schema.Union([
	Schema.Struct({kind: Schema.Literal('silence')}),
	Schema.Struct({
		kind: Schema.Literal('speech'),
		segments: Schema.Array(Schema.Struct({start: DurationFromSeconds, text: Schema.String}))
	})
])

export class TranscriptionResponse extends Schema.Class<TranscriptionResponse, {readonly brand: unique symbol}>(
	'stash/TranscriptionResponse'
)({
	candidates: Schema.OptionFromOptionalKey(
		Schema.Array(
			Schema.Struct({
				content: Schema.OptionFromOptionalKey(
					Schema.Struct({
						parts: Schema.Array(
							Schema.Struct({text: Schema.String, thought: Schema.OptionFromOptional(Schema.Boolean)})
						)
					})
				),
				finishReason: Schema.OptionFromOptionalKey(Schema.String)
			})
		)
	)
}) {}
