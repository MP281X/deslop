import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- In-memory tracer stands in for the exporter; no transport is exercised.
import {
	Array,
	Boolean,
	DateTime,
	Context,
	Deferred,
	Effect,
	FileSystem,
	Function,
	Struct,
	flow,
	Layer,
	MutableRef,
	Option,
	Ref,
	Stream,
	Tracer,
	pipe
} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {UserId} from '@deslop/runtime/shared/auth'

import {layerOrganizing} from './server.ts'

import {Listing} from '#listing/server.ts'
import {MediaError} from '#media/contract.ts'
import {Media} from '#media/server.ts'
import type {Picture} from '#notes/contract.ts'
import {Extraction, NoteId, NotesError, PdfBytes} from '#notes/contract.ts'
import {Runs} from '#notes/runs.ts'
import {Notes} from '#notes/server.ts'
import {composeAttempt} from '#notes/shared.ts'
import {Sources} from '#sources/server.ts'
import {Organizer} from '#tags/server.ts'
import {Transcripts} from '#transcripts/server.ts'

const SHORT = 'https://t.co/example'
const FINAL = 'https://example.com/article'
const FIRST = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c01')
const SECOND = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c02')
const USER = UserId.make('github:1')

const resolverTimeout = Effect.timeoutOrElse({
	duration: '15 seconds',
	orElse: () => Effect.fail(NotesError.make({message: 'The short link took too long to answer.'}))
})

function page(url: string) {
	return Extraction.make({
		author: Option.none(),
		image: Option.none(),
		slides: Option.none(),
		text: 'The article text',
		title: 'An article',
		url,
		video: Option.none()
	})
}

const start = Effect.fnUntraced(function* (
	sources: Partial<Sources['Service']>,
	media: Partial<Media['Service']> = {},
	onInput: (input: {
		document: Option.Option<Uint8Array>
		images: Picture[]
		text: string
	}) => Effect.Effect<void> = () => Effect.void
) {
	const context = yield* Layer.build(
		pipe(
			layerOrganizing,
			Layer.provideMerge(Listing.layer),
			Layer.provideMerge(Notes.layer(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped())),
			Layer.provide([
				SqliteClient.layer({filename: ':memory:'}),
				Reactivity.layer,
				Runs.layer,
				Layer.mock(Sources, sources),
				Layer.mock(Organizer, {
					organize: (_user, input) =>
						Effect.as(onInput({document: input.document, images: input.images, text: input.note.text}), {
							body: input.note.content,
							definitions: [],
							screenText: '',
							summary: input.note.content,
							tags: [],
							title: input.note.title,
							topics: ''
						})
				}),
				Layer.mock(Media, media),
				Layer.mock(Transcripts, {})
			])
		)
	)
	return {listing: Context.get(context, Listing), notes: Context.get(context, Notes)}
})

function settled(services: {notes: Notes['Service']; listing: Listing['Service']}, id: NoteId) {
	return pipe(
		services.listing.saveActivity(id),
		Stream.filter(Option.exists(value => value.status !== 'organizing')),
		Stream.runHead,
		Effect.andThen(services.notes.get(id))
	)
}

it.layer(NodeServices.layer)(test =>
	test.effect(
		'retries the timed-out resolver and extracts only its resolved URL',
		Effect.fnUntraced(function* () {
			const asked = yield* Deferred.make<void>()
			const calls = yield* Ref.make(Array.empty<string>())
			const spans = MutableRef.make(Array.empty<Tracer.Span>())
			const tracer = Tracer.make({
				span: options => {
					const span = new Tracer.NativeSpan(options)
					if (span.name === 'Notes.firstReadable') MutableRef.update(spans, Array.append(span))
					return span
				}
			})
			const services = yield* Effect.provideService(
				start({
					extract: Effect.fnUntraced(function* (url) {
						yield* Ref.update(calls, Array.append(`extract ${url}`))
						return page(url)
					}),
					resolve: Effect.fnUntraced(function* (url) {
						if (Array.isReadonlyArrayNonEmpty(yield* Ref.getAndUpdate(calls, Array.append(`resolve ${url}`)))) {
							return FINAL
						}
						return yield* resolverTimeout(Effect.andThen(Deferred.succeed(asked, undefined), Effect.never))
					})
				}),
				Tracer.Tracer,
				tracer
			)
			yield* Effect.provideService(services.notes.capture(USER, {id: FIRST, text: SHORT}), Tracer.Tracer, tracer)
			yield* Deferred.await(asked)
			yield* TestClock.adjust('15 seconds')
			const note = yield* settled(services, FIRST)
			assert.deepStrictEqual(yield* Ref.get(calls), [`resolve ${SHORT}`, `resolve ${SHORT}`, `extract ${FINAL}`])
			assert.deepStrictEqual([note.status, note.url, note.content], ['ready', Option.some(FINAL), 'The article text'])
			assert.deepStrictEqual(
				Array.map(MutableRef.get(spans), span => [span.attributes.get('source'), span.attributes.get('elapsed_ms')]),
				[['extract', 15_000]]
			)
		})
	)
)

it.layer(NodeServices.layer)(test =>
	test.effect(
		'saves a short link that takes sixteen seconds to redirect',
		Effect.fnUntraced(function* () {
			const asked = yield* Deferred.make<void>()
			const calls = yield* Ref.make(Array.empty<string>())
			const redirected = Effect.as(Effect.sleep('16 seconds'), FINAL)
			const services = yield* start({
				extract: Effect.fnUntraced(function* (url) {
					yield* Ref.update(calls, Array.append(`extract ${url}`))
					assert.strictEqual(url, SHORT)
					return page(yield* redirected)
				}),
				resolve: Effect.fnUntraced(function* (url) {
					yield* Ref.update(calls, Array.append(`resolve ${url}`))
					return yield* pipe(Deferred.succeed(asked, undefined), Effect.andThen(redirected), resolverTimeout)
				})
			})
			yield* services.notes.capture(USER, {id: FIRST, text: SHORT})
			yield* Deferred.await(asked)
			yield* TestClock.adjust('46 seconds')
			const note = yield* settled(services, FIRST)
			assert.deepStrictEqual(yield* Ref.get(calls), [`resolve ${SHORT}`, `resolve ${SHORT}`, `extract ${SHORT}`])
			assert.deepStrictEqual([note.status, note.url, note.content], ['ready', Option.some(SHORT), 'The article text'])
		})
	)
)

it.layer(NodeServices.layer)(test =>
	test.effect(
		'joins a short link into a note already saved at its resolved URL without extracting it again',
		Effect.fnUntraced(function* () {
			const extracted = yield* Ref.make(Array.empty<string>())
			const services = yield* start({
				extract: Effect.fnUntraced(function* (url) {
					yield* Ref.update(extracted, Array.append(url))
					return page(url)
				}),
				resolve: () => Effect.succeed(FINAL)
			})
			yield* services.notes.capture(USER, {id: FIRST, text: FINAL})
			yield* settled(services, FIRST)
			yield* services.notes.capture(USER, {id: SECOND, text: SHORT})
			yield* pipe(
				services.listing.saveActivity(SECOND),
				Stream.filter(Option.exists(value => value.status !== 'organizing')),
				Stream.runHead
			)
			assert.deepStrictEqual(yield* services.notes.findNote(SECOND), Option.none())
			assert.deepStrictEqual(yield* services.notes.capture(USER, {id: SECOND, text: SHORT}), {
				changed: false,
				id: FIRST
			})
			assert.deepStrictEqual(yield* Ref.get(extracted), [FINAL])
		})
	)
)

it.layer(NodeServices.layer)(test => {
	test.effect(
		'resends the original draft after a lost receipt without creating another note or starting the organizer again',
		Effect.fnUntraced(function* () {
			const seen = yield* Ref.make(Array.empty<string>())
			const services = yield* start({}, {}, input => Ref.update(seen, Array.append(input.text)))
			const attempt = composeAttempt('A draft that was saved before the reply was lost', 1)
			const lost = NotesError.make({message: 'Reply lost'})
			assert.strictEqual(yield* Effect.flip(Effect.andThen(services.notes.capture(USER, attempt), lost)), lost)
			yield* settled(services, attempt.id)
			assert.deepStrictEqual(yield* services.notes.capture(USER, composeAttempt(attempt.text, 1, attempt)), {
				changed: false,
				id: attempt.id
			})
			assert.deepStrictEqual(yield* Ref.get(seen), [attempt.text])
			assert.strictEqual((yield* services.listing.list({cursor: Option.none(), limit: 10, query: ''})).total, 1)
			assert.notStrictEqual(
				(yield* services.notes.capture(USER, composeAttempt('A different draft', 1, attempt))).id,
				attempt.id
			)
		})
	)

	test.effect(
		'keeps photo originals, passes only admitted pictures, and does not ask the organizer when resizing fails',
		Effect.fnUntraced(function* () {
			const seen = yield* Ref.make(Array.empty<number>())
			const resizes = yield* Ref.make(0)
			const derivative = Uint8Array.of(1, 2, 3)
			const services = yield* start(
				{},
				{
					budget: Effect.succeed({deadline: DateTime.makeUnsafe(0), directory: ''}),
					photo: () =>
						pipe(
							resizes,
							Ref.getAndUpdate(count => count + 1),
							Effect.flatMap(count => {
								if (count === 0) return Effect.succeed(derivative)
								return MediaError.make({message: 'Cannot resize'})
							})
						)
				},
				input =>
					Ref.update(
						seen,
						Array.appendAll(Array.map(input.images, flow(Struct.get('bytes'), Struct.get('byteLength'))))
					)
			)

			yield* Effect.forEach(
				[
					[FIRST, 5_000_000],
					[SECOND, 5_000_001],
					[NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c03'), 5_000_002]
				] as const,
				Effect.fnUntraced(function* (entry, index) {
					const original = new Uint8Array(entry[1])
					original[0] = 7
					yield* services.notes.captureFile(USER, {body: Stream.make(original), id: entry[0], type: 'image/jpeg'})
					const note = yield* settled(services, entry[0])
					const kept = yield* services.notes.image(entry[0], 'original')
					assert.strictEqual(kept.bytes.byteLength, entry[1])
					assert.strictEqual(kept.bytes[0], 7)
					assert.strictEqual(
						note.status,
						Boolean.match(index === 2, {onFalse: Function.constant('ready'), onTrue: Function.constant('failed')})
					)
				}),
				{concurrency: 1, discard: true}
			)
			assert.deepStrictEqual(yield* Ref.get(seen), [5_000_000, derivative.byteLength])
			assert.strictEqual(yield* Ref.get(resizes), 2)
		})
	)
})

it.layer(NodeServices.layer)(test => {
	test.effect(
		'organizes the original PDF once, even if its capture is resent',
		Effect.fnUntraced(function* () {
			const seen = yield* Ref.make(Array.empty<Option.Option<Uint8Array>>())
			const document = new TextEncoder().encode('%PDF-1.7')
			const services = yield* start({}, {}, input => Ref.update(seen, Array.append(input.document)))
			yield* services.notes.captureFile(USER, {body: Stream.make(document), id: FIRST, type: 'application/pdf'})
			const note = yield* settled(services, FIRST)
			yield* services.notes.captureFile(USER, {
				body: Stream.die('A replay should not read its body.'),
				id: FIRST,
				type: 'application/pdf'
			})
			assert.deepStrictEqual(
				[note.file, note.image, note.status],
				[Option.some('application/pdf'), Option.none(), 'ready']
			)
			assert.deepStrictEqual(yield* Ref.get(seen), [Option.some(document)])
		})
	)
	test.effect(
		'refuses a PDF larger than the capture limit without keeping a note',
		Effect.fnUntraced(function* () {
			const services = yield* start({})
			const failure = yield* Effect.flip(
				services.notes.captureFile(USER, {
					body: Stream.make(new Uint8Array(PdfBytes + 1)),
					id: FIRST,
					type: 'application/pdf'
				})
			)
			assert.strictEqual(failure.reason, 'TooLarge')
			assert.deepStrictEqual(yield* services.notes.findNote(FIRST), Option.none())
		})
	)
})
