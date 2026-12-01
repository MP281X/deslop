import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- In-memory tracer stands in for the exporter; no transport is exercised.
import {
	Array,
	Context,
	Deferred,
	Effect,
	FileSystem,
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
import {Media} from '#media/server.ts'
import {Extraction, NoteId, NotesError} from '#notes/contract.ts'
import {Runs} from '#notes/runs.ts'
import {Notes} from '#notes/server.ts'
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

const start = Effect.fnUntraced(function* (sources: Partial<Sources['Service']>) {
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
						Effect.succeed({
							body: input.note.content,
							definitions: [],
							screenText: '',
							summary: input.note.content,
							tags: [],
							title: input.note.title,
							topics: ''
						})
				}),
				Layer.mock(Media, {}),
				Layer.mock(Transcripts, {})
			])
		)
	)
	return {listing: Context.get(context, Listing), notes: Context.get(context, Notes)}
})

function settled(services: {notes: Notes['Service']; listing: Listing['Service']}, id: NoteId) {
	return pipe(
		services.listing.saveActivity(id),
		Stream.filter(state => Option.exists(state, value => value.status !== 'organizing')),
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
				Stream.filter(state => Option.exists(state, value => value.status !== 'organizing')),
				Stream.runHead
			)
			assert.deepStrictEqual(yield* services.notes.findNote(SECOND), Option.none())
			assert.strictEqual(yield* services.notes.capture(USER, {id: SECOND, text: SHORT}), FIRST)
			assert.deepStrictEqual(yield* Ref.get(extracted), [FINAL])
		})
	)
)
