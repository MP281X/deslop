import {
	Array,
	Boolean,
	DateTime,
	Effect,
	Function,
	Number,
	Option,
	Path,
	Ref,
	Result,
	Schedule,
	Struct,
	Schema,
	String,
	pipe
} from 'effect'

import {Reactivity} from 'effect/reactivity'

import type {UserId} from '@deslop/runtime/shared/auth'

import type {Readable} from './tag.ts'
import {noteTagger} from './tag.ts'

import type {MediaError, Still} from '#media/contract.ts'
import {clock} from '#media/media-text.ts'
import {Media} from '#media/server.ts'
import {commentOf, hasVideo, isVideo, plainText} from '#notes/content.ts'
import {NoteChange} from '#notes/contract.ts'
import type {Extraction, FileType, NoteId, Picture, Note} from '#notes/contract.ts'
import {Runs} from '#notes/runs.ts'
import {Notes} from '#notes/server.ts'
import {captureTarget, sourceOf} from '#notes/shared.ts'
import {Sources} from '#sources/server.ts'
import {Transcripts} from '#transcripts/server.ts'

function still(frame: Still) {
	return {bytes: frame.bytes, label: `Video still at [${clock(frame.seconds)}]`, type: 'image/jpeg'} satisfies Picture
}

// A restart reuses the saved speech unless the note is still waiting for a replacement.
function needsTranscript(note: Note) {
	return note.status === 'refreshing' || Option.isNone(note.transcript)
}

type TextSource = typeof TextSource.Type
const TextSource = Schema.Literals(['original', 'extract', 'transcript', 'organized'])

export function* noteReader() {
	const path = yield* Path.Path
	const sources = yield* Sources
	const media = yield* Media
	const transcripts = yield* Transcripts
	const notes = yield* Notes
	const reactivity = yield* Reactivity.Reactivity
	const runs = yield* Runs
	const tag = yield* noteTagger
	// TikTok's preview image links expire within days, so the server keeps the image; a regenerated note keeps its own.
	const keepPreview = Effect.fnUntraced(function* (note: Note, preview: Extraction['image']) {
		if (Option.isSome(note.image)) return
		for (const image of Option.toArray(preview)) yield* notes.storeImage(note.id, yield* sources.image(image))
	})

	// A media failure is logged; one Gateway refused, whose message says what to do, or one that spent the note's budget also leaves its message on the note, so a note that ends with nothing to read says why.
	function explained(id: NoteId, error: MediaError) {
		if (error.reason === undefined) return Effect.void
		return notes.persist(id, NoteChange.cases.issue.make({issue: error.message}))
	}

	function untranscribed(id: NoteId) {
		return (error: MediaError) => Effect.andThen(Effect.logWarning('No transcript', error), explained(id, error))
	}

	function framesOf(id: NoteId, frames: Effect.Effect<Still[], MediaError>) {
		return Effect.catch(frames, error =>
			pipe(
				Effect.logWarning('No video frames', error),
				Effect.andThen(explained(id, error)),
				Effect.as(Array.empty<Still>())
			)
		)
	}

	// Read video details and frames, then tag the note; details replace content for non-X links, and for X only when useInfo says the post itself could not be read.
	const watch = Effect.fnUntraced(function* (
		userId: UserId,
		note: Note,
		input: {slides: Picture[]; url: string; useInfo: boolean; video: string},
		readable: Readable
	) {
		// The transcript and the frames each run yt-dlp, so they run concurrently under the note's one media budget; the transcript is stored as soon as it arrives, and tagging waits for both.
		const budget = yield* media.budget
		const read = pipe(
			transcripts.read(budget, userId, input.url, Option.some(input.video)),
			Effect.tapError(error =>
				Effect.andThen(Effect.logWarning('The video could not be read', error), explained(note.id, error))
			),
			Effect.option
		)
		const [, frames] = yield* Effect.all(
			[
				Effect.gen(function* () {
					const details = Option.getOrUndefined(yield* read)
					if (details === undefined) {
						yield* notes.persist(
							note.id,
							NoteChange.cases.video.make({content: Option.none(), transcript: Option.none()})
						)
					} else {
						const content = Option.liftPredicate(
							details.info,
							Function.constant(sourceOf(input.url) !== 'X' || input.useInfo)
						)
						const title = String.slice(details.title, 0, 120)
						const transcript = yield* pipe(
							details.transcript((elapsed, total) =>
								Effect.andThen(runs.track(note.id, {elapsed, title, total}), reactivity.invalidate(['stashProgress']))
							),
							Effect.tapError(untranscribed(note.id)),
							Effect.option,
							Effect.when(Effect.succeed(needsTranscript(note))),
							Effect.map(Option.flatten)
						)
						yield* notes.persist(note.id, NoteChange.cases.video.make({content, transcript}))
					}
					yield* readable
				}),
				framesOf(note.id, media.frames(budget, input.video))
			],
			{concurrency: 2}
		)
		yield* tag(userId, note.id, [...input.slides, ...Array.map(frames, still)], readable)
	}, Effect.scoped)

	const organizeLink = Effect.fnUntraced(function* (userId: UserId, note: Note, link: string, readable: Readable) {
		const extraction = yield* pipe(
			sources.extract(
				link,
				Option.getOrElse(note.openUrl, () => captureTarget(note.text) ?? link)
			),
			Effect.tapError(error => Effect.logWarning('The saved link could not be extracted', error)),
			Effect.result
		)
		yield* notes.change(note.id, NoteChange.cases.extract.make({extraction}))
		yield* readable
		for (const page of Option.toArray(Result.getSuccess(extraction))) {
			yield* Effect.ignore(keepPreview(note, page.image), {log: 'Warn', message: 'The preview image was not kept'})
		}
		const slides = yield* pipe(
			Result.getSuccess(extraction),
			Option.flatMap(Struct.get('slides')),
			Option.toArray,
			Array.flatten,
			Effect.forEach(
				Effect.fnUntraced(function* (image, index) {
					const found = yield* Effect.result(sources.image(image))
					if (Result.isFailure(found)) {
						yield* Effect.logWarning('A slide was not read', found.failure)
						return Option.none()
					}
					return Option.some({...found.success, label: `Image ${index + 2}`})
				}),
				{concurrency: 4}
			),
			Effect.map(Array.getSomes)
		)
		// A video site can refuse the page reader and still answer yt-dlp; a read X post names its video or has none.
		return yield* pipe(
			extraction,
			Result.match({
				onFailure: () => Option.liftPredicate(link, hasVideo),
				onSuccess: page =>
					Option.orElse(page.video, () =>
						Option.liftPredicate(page.url, Function.constant(hasVideo(page.url) && sourceOf(page.url) !== 'X'))
					)
			}),
			Option.match({
				onNone: () => tag(userId, note.id, slides, readable),
				onSome: video =>
					watch(
						userId,
						note,
						{
							slides,
							url: Result.match(extraction, {onFailure: () => link, onSuccess: page => page.url}),
							useInfo: Result.isFailure(extraction),
							video
						},
						readable
					)
			})
		)
	})

	const resolveLink = Effect.fnUntraced(function* (userId: UserId, id: NoteId, original: string, readable: Readable) {
		const link = yield* pipe(
			sources.resolve(original),
			Effect.retry({
				schedule: Schedule.recurs(1),
				// Timeout and a missing redirect may have no reason code.
				while: error => error.reason === undefined || error.reason === 'Unreachable'
			}),
			// Extraction has more time to follow redirects than the resolver.
			Effect.catch(error => Effect.as(Effect.logWarning('The short link was not resolved', error), original))
		)
		return yield* Effect.flatMap(
			notes.resolved(id, link),
			Option.match({
				// A deleted or merged note has nothing left to organize.
				onNone: () => Effect.void,
				onSome: note => organizeLink(userId, note, link, readable)
			})
		)
	})

	const organizeFile = Effect.fnUntraced(function* (userId: UserId, note: Note, type: FileType, readable: Readable) {
		if (!isVideo(type)) return yield* tag(userId, note.id, [], readable)
		const stored = path.join(notes.directories.files, note.id)
		const budget = yield* media.budget
		const [stills] = yield* Effect.all(
			[
				Effect.gen(function* () {
					const frames = yield* framesOf(note.id, media.fileFrames(budget, stored))
					yield* pipe(
						Array.head(frames),
						Option.match({
							onNone: () => Effect.void,
							onSome: frame => notes.storeImage(note.id, {bytes: frame.bytes, type: 'image/jpeg'})
						}),
						Effect.ignore({log: 'Warn', message: 'The video preview was not kept'})
					)
					return frames
				}),
				Boolean.match(needsTranscript(note), {
					onFalse: () => Effect.void,
					onTrue: () =>
						pipe(
							transcripts.fileTranscript(budget, userId, stored),
							Effect.tapError(untranscribed(note.id)),
							Effect.option,
							Effect.flatMap(transcript =>
								notes.persist(note.id, NoteChange.cases.video.make({content: Option.none(), transcript}))
							),
							Effect.andThen(readable)
						)
				})
			],
			{concurrency: 2}
		)
		yield* tag(userId, note.id, pipe(stills, Array.drop(1), Array.map(still)), readable)
	}, Effect.scoped)

	return Effect.fnUntraced(function* (note: Note, fresh: boolean) {
		const seen = yield* Ref.make(false)
		const accepted = DateTime.toEpochMillis(note.createdAt)
		const mark = Effect.fnUntraced(function* (source: TextSource) {
			if (yield* Ref.getAndSet(seen, true)) return
			const now = yield* DateTime.now
			yield* Effect.withSpan(Effect.void, 'Notes.firstReadable', {
				attributes: {
					elapsed_ms: Boolean.match(source === 'original', {
						onFalse: () => Number.max(0, DateTime.toEpochMillis(now) - accepted),
						onTrue: Function.constant(0)
					}),
					source
				}
			})
		})
		if (fresh && String.isNonEmpty(commentOf(note.text))) yield* mark('original')
		// Check the committed row, not the provider answer: a removed or empty note is not readable.
		const readable = Effect.ignore(
			Effect.gen(function* () {
				if (!fresh || (yield* Ref.get(seen))) return
				const saved = Option.getOrUndefined(yield* notes.findNote(note.id))
				if (saved === undefined) return
				if (String.isNonEmpty(commentOf(saved.text))) return yield* mark('original')
				if (String.isNonEmpty(plainText(Option.getOrElse(saved.transcript, Function.constant(''))))) {
					return yield* mark('transcript')
				}
				if (String.isNonEmpty(plainText(saved.content))) return yield* mark('extract')
				if (String.isNonEmpty(plainText(Option.getOrElse(saved.body, Function.constant(''))))) yield* mark('organized')
			}),
			{log: 'Warn', message: 'First readable text could not be measured'}
		)
		yield* Option.match(note.file, {
			onNone: () =>
				Option.match(note.url, {
					onNone: () => tag(note.requester, note.id, [], readable),
					onSome: link => resolveLink(note.requester, note.id, link, readable)
				}),
			onSome: type => organizeFile(note.requester, note, type, readable)
		})
	})
}
