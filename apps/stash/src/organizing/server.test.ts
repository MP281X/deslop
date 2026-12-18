import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	DateTime,
	Effect,
	FileSystem,
	Function,
	Layer,
	Number,
	Option,
	Predicate,
	Ref,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {UserId} from '@deslop/runtime/shared/auth'

import {exhaustedNotes} from './notifications.ts'
import {Reader} from './read.ts'
import {layerOrganizing} from './server.ts'
import {layerReads} from './workflow.ts'

import {Listing} from '#listing/server.ts'
import {MediaBudget, MediaError} from '#media/contract.ts'
import {Media} from '#media/server.ts'
import type {Note} from '#notes/contract.ts'
import {Capture, Extraction, Image, NoteId, NotesError, Organization, TagName} from '#notes/contract.ts'
import {Runs} from '#notes/runs.ts'
import {Notes} from '#notes/server.ts'
import {Pages} from '#rules/server.ts'
import {Linked} from '#sources/document.ts'
import {Sources} from '#sources/server.ts'
import {Organizer, Spent} from '#tags/server.ts'
import {Transcripts} from '#transcripts/server.ts'

const POST = 'https://example.com/article'
const VIDEO = 'https://www.youtube.com/watch?v=USeyDcWyVCc'
const DOCS = 'https://example.com/docs'
const FIRST = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c01')
const SECOND = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c02')
const USER = UserId.make('github:1')
const GONE = NotesError.make({message: 'The post is gone.', reason: Option.some('Unreachable')})
const REFUSAL = MediaError.make({
	message: 'Save your OpenCode service account key in Gateway',
	reason: Option.some('Refused')
})

function page(url: string, title: string, text: string) {
	return Extraction.make({author: Option.none(), image: Option.none(), text, title, url, video: Option.none()})
}

// The workers over a fresh database and folder, with the extractors and the AI stood in: the post links its docs and a site menu, and the organizer follows only the docs.
const start = Effect.fnUntraced(function* (
	failing: Ref.Ref<number>,
	tag: Ref.Ref<string>,
	failure: NotesError = GONE,
	options: {
		readonly body?: string
		readonly choose?: (input: Parameters<Organizer['Service']['choose']>[1]) => readonly Linked[]
		readonly transcriptFailure?: MediaError
	} = {}
) {
	const reads = yield* Ref.make(Array.empty<string>())
	const budgets = yield* Ref.make(Array.empty<number>())
	const offered = yield* Ref.make(Array.empty<readonly Linked[]>())
	const context = yield* Layer.build(
		layerOrganizing.pipe(
			Layer.provide(layerReads),
			Layer.provideMerge(Layer.mergeAll(Listing.layer, Reader.layer, Pages.layer)),
			Layer.provideMerge(Notes.layer(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped())),
			Layer.provideMerge(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)),
			Layer.provideMerge(Runs.layer),
			Layer.provide([
				Layer.mock(Sources, {
					extract: Effect.fnUntraced(function* (link: string) {
						yield* Ref.update(reads, Array.append(link))
						if (String.includes(link, 'docs')) return page(DOCS, 'Docs page', 'Docs words')
						if ((yield* Ref.getAndUpdate(failing, Number.decrement)) > 0) return yield* failure
						return page(
							link,
							'An article',
							options.body ??
								'Intro\n\n![Chart](https://example.com/chart.png)\n\nSee [Docs](https://example.com/docs) or [Menu](https://example.com/menu).'
						)
					}),
					image: () => Effect.succeed(Image.make({bytes: new Uint8Array([7]), type: 'image/png'}))
				}),
				Layer.mock(Organizer, {
					choose: Effect.fnUntraced(function* (...[_user, input]: Parameters<Organizer['Service']['choose']>) {
						yield* Ref.update(budgets, Array.append(input.budget))
						yield* Ref.update(offered, Array.append(input.links))
						return {
							chosen: Predicate.isNotUndefined(options.choose)
								? options.choose(input)
								: Array.filter(input.links, (link: Linked) => link.text === 'Docs'),
							spent: Spent.none
						}
					}),
					organize: () =>
						Effect.map(Ref.get(tag), name => ({
							organization: Organization.make({
								definitions: [],
								lessons: [],
								summary: 'Summary',
								tags: [TagName.make(name)],
								title: 'An article'
							}),
							spent: Spent.none
						}))
				}),
				Layer.mock(Media, {
					budget: Effect.map(DateTime.now, now =>
						MediaBudget.make({deadline: DateTime.add(now, {hours: 1}), directory: '/tmp/stash-test'})
					),
					frames: () => Effect.succeed([])
				}),
				Layer.mock(Transcripts, {
					read: () =>
						Effect.succeed({
							info: 'Video info',
							title: 'Video',
							transcript: () =>
								Predicate.isNotUndefined(options.transcriptFailure)
									? Effect.fail(options.transcriptFailure)
									: Effect.succeed({complete: true, text: Option.some('[00:00] Spoken words.\n')})
						})
				})
			])
		)
	)
	const notes = Context.get(context, Notes)
	const listing = Context.get(context, Listing)
	return {
		article: listing.article(FIRST),
		budgets,
		exhausted: Effect.provideContext(exhaustedNotes, context),
		notes,
		offered,
		reader: Context.get(context, Reader),
		reads,
		// Each automatic retry leaves the same status. Wait for the commit of that attempt.
		settled: Effect.fnUntraced(function* (retries = 0) {
			return yield* listing.article(FIRST).pipe(
				Stream.filter(note => note.status === 'ready' || (note.status === 'failed' && note.retries === retries)),
				Stream.runHead,
				Effect.flatMap(Effect.fromOption)
			)
		}),
		sql: Context.get(context, SqliteClient.SqliteClient)
	}
})

it.layer(NodeServices.layer)(test => {
	test.effect(
		'reads a saved link whole with its pictures in place and the links the organizer chose, and files it',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'))
			yield* server.notes.capture(USER, Capture.make({id: FIRST, text: POST}))
			const note = yield* server.settled()
			const document = Option.getOrElse(note.document, Function.constant(''))
			assert.strictEqual(note.status, 'ready')
			for (const part of ['# An article', 'Intro', '![Chart](picture:0)', '## Docs page', 'Docs words']) {
				assert.include(document, part)
			}
			assert.deepStrictEqual(yield* Ref.get(server.reads), [POST, DOCS])
			assert.deepStrictEqual(yield* Ref.get(server.budgets), [29, 28])
			assert.deepStrictEqual(Array.map(yield* server.notes.tagEntries(), Struct.get('name')), ['interface'])
		})
	)

	test.effect(
		'fails a note whose post cannot be read with the reader’s words, and Retry reads it again',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(1), yield* Ref.make('interface'))
			yield* server.notes.capture(USER, Capture.make({id: FIRST, text: POST}))
			const failed = yield* server.settled()
			assert.deepStrictEqual([failed.status, failed.issue], ['failed', Option.some(GONE.message)])
			yield* server.notes.retry(USER, FIRST)
			assert.strictEqual((yield* server.settled()).status, 'ready')
		})
	)

	test.effect(
		'asks a failed note again by itself ten minutes after it failed',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(1), yield* Ref.make('interface'))
			yield* server.notes.capture(USER, Capture.make({id: FIRST, text: POST}))
			assert.strictEqual((yield* server.settled()).status, 'failed')
			yield* TestClock.adjust('11 minutes')
			assert.strictEqual((yield* server.settled(1)).status, 'ready')
		})
	)

	test.effect(
		'waits for all three failed retries and forgets a recovered save',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(4), yield* Ref.make('interface'))
			yield* server.notes.capture(USER, Capture.make({id: FIRST, text: POST}))
			for (const step of [
				{attempt: 0, minutes: 10},
				{attempt: 1, minutes: 20},
				{attempt: 2, minutes: 40}
			]) {
				const failed = yield* server.settled(step.attempt)
				assert.strictEqual(failed.status, 'failed')
				assert.deepStrictEqual(yield* server.exhausted, [])
				const due = yield* Effect.fromOption(failed.retryAt)
				// A scan may have fired one tick before the clock reached the end of the last step.
				const now = yield* DateTime.now
				assert.isTrue(
					DateTime.between(due, {
						maximum: DateTime.add(now, {minutes: step.minutes}),
						minimum: DateTime.add(now, {minutes: Number.decrement(step.minutes)})
					})
				)
				yield* due.pipe(DateTime.add({minutes: 1}), DateTime.toEpochMillis, TestClock.setTime)
			}
			assert.strictEqual((yield* server.settled(3)).status, 'failed')
			assert.deepStrictEqual(
				Array.map(yield* server.exhausted, notice => [notice.audience, notice.id, notice.subject, notice.path]),
				[[{owner: USER}, `save:${FIRST}`, Option.some(FIRST), Option.some(`/notes/${FIRST}`)]]
			)
			yield* server.notes.retry(USER, FIRST)
			assert.strictEqual((yield* server.settled()).status, 'ready')
			assert.deepStrictEqual(yield* server.exhausted, [])
		})
	)

	test.effect(
		'never asks a removed post again and never reports it as out of retries',
		Effect.fnUntraced(function* () {
			const removed = NotesError.make({message: 'The post was removed.', reason: Option.some('Removed')})
			const server = yield* start(yield* Ref.make(1), yield* Ref.make('interface'), removed)
			yield* server.notes.capture(USER, Capture.make({id: FIRST, text: POST}))
			const failed = yield* server.settled()
			assert.deepStrictEqual(
				[failed.status, failed.failure, failed.retryAt],
				['failed', Option.some('Permanent'), Option.none()]
			)
			yield* TestClock.adjust('2 hours')
			assert.deepStrictEqual(yield* server.exhausted, [])
			assert.deepStrictEqual(yield* Ref.get(server.reads), [POST])
		})
	)

	test.effect(
		'keeps a note’s tags when it is read again, with its pictures, and the note as it was when its post is gone',
		Effect.fnUntraced(function* () {
			const failing = yield* Ref.make(0)
			const tag = yield* Ref.make('interface')
			const server = yield* start(failing, tag)
			yield* server.notes.capture(USER, Capture.make({id: FIRST, text: POST}))
			const first = yield* server.settled()
			yield* Ref.set(tag, 'growth')
			yield* server.reader.readWhole(first, (_name, _success, effect) => effect, yield* server.notes.revision(FIRST))
			assert.deepStrictEqual((yield* server.notes.picture(FIRST, 0)).bytes, new Uint8Array([7]))
			assert.deepStrictEqual(Array.map(yield* server.notes.tagEntries(), Struct.get('name')), ['interface'])
			yield* Ref.set(failing, 1)
			assert.strictEqual(
				(yield* Effect.flip(
					server.reader.readWhole(first, (_name, _success, effect) => effect, yield* server.notes.revision(FIRST))
				)).message,
				GONE.message
			)
			const kept = yield* server.notes.get(FIRST)
			assert.deepStrictEqual([kept.status, kept.document], ['ready', first.document])
		})
	)

	test.effect(
		'skips malformed links before and after selection while keeping valid selected pages',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'), GONE, {
				body: 'See [Broken](https://exa[mple.com/bad) and [Docs](https://example.com/docs).',
				choose: input =>
					Array.isReadonlyArrayEmpty(input.links)
						? []
						: [Linked.make({text: 'Bad', url: 'https://[invalid'}), ...input.links]
			})
			yield* server.notes.capture(USER, Capture.make({id: FIRST, text: POST}))
			const note = yield* server.settled()
			const document = Option.getOrElse(note.document, Function.constant(''))
			assert.strictEqual(note.status, 'ready')
			assert.include(document, '## Docs page')
			assert.deepStrictEqual(
				pipe(
					Array.head(yield* Ref.get(server.offered)),
					Option.getOrElse(Array.empty<Linked>),
					Array.map(Struct.get('url'))
				),
				[DOCS]
			)
			assert.deepStrictEqual(yield* Ref.get(server.reads), [POST, DOCS])
		})
	)

	test.effect(
		'leaves a lost paid answer for an explicit new read',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'), GONE, {
				transcriptFailure: MediaError.make({message: 'Lost response', reason: Option.some('Unconfirmed')})
			})
			yield* server.notes.capture(USER, Capture.make({id: FIRST, text: VIDEO}))
			const failed = yield* server.settled()
			assert.deepStrictEqual([failed.failure, failed.retryAt], [Option.some('Permanent'), Option.none()])
		})
	)

	test.effect(
		'preserves Gateway Refused transcription instructions as Unavailable, and keeps other media errors generic',
		Effect.fnUntraced(function* () {
			const refused = yield* start(yield* Ref.make(0), yield* Ref.make('interface'), GONE, {transcriptFailure: REFUSAL})
			yield* refused.notes.capture(USER, Capture.make({id: FIRST, text: VIDEO}))
			const unavailable = yield* refused.settled()
			assert.deepStrictEqual(
				[unavailable.status, unavailable.failure, unavailable.issue, Option.isSome(unavailable.retryAt)],
				['failed', Option.some('Unavailable'), Option.some(REFUSAL.message), true]
			)

			const broken = yield* start(yield* Ref.make(0), yield* Ref.make('interface'), GONE, {
				transcriptFailure: MediaError.make({message: 'yt-dlp crashed', reason: Option.none()})
			})
			yield* broken.notes.capture(USER, Capture.make({id: FIRST, text: VIDEO}))
			const transient = yield* broken.settled()
			assert.deepStrictEqual(
				[transient.status, transient.failure, transient.issue],
				['failed', Option.some('Transient'), Option.some('Stash could not hear the video.')]
			)
		})
	)

	test.effect(
		'retries one failed update and keeps its saved copy until the new read succeeds',
		Effect.fnUntraced(function* () {
			const failing = yield* Ref.make(1)
			const server = yield* start(failing, yield* Ref.make('interface'))
			const other = UserId.make('github:2')
			for (const id of [FIRST, SECOND]) {
				yield* server.sql`INSERT INTO notes(id,createdAt,requester,source,status,title,summary,text,content,url,rereadIssue)
					VALUES(${id},1,${USER},'Website','ready','Saved','Original',${POST},'Old copy',${POST},'private provider details')`
			}
			yield* server.notes.retry(other, FIRST)
			const kept = yield* server.article.pipe(
				Stream.filter(note => Option.contains(note.rereadIssue, GONE.message)),
				Stream.runHead,
				Effect.flatMap(Effect.fromOption)
			)
			assert.deepStrictEqual(
				[kept.requester, kept.content, kept.summary, kept.status],
				[other, 'Old copy', 'Original', 'ready']
			)
			yield* server.notes.retry(other, FIRST)
			const updated = yield* server.article.pipe(
				Stream.filter(note => Option.isSome(note.document)),
				Stream.runHead,
				Effect.flatMap(Effect.fromOption)
			)
			assert.deepStrictEqual([updated.title, updated.rereadIssue], ['An article', Option.none()])
			assert.deepStrictEqual((yield* server.notes.get(SECOND)).rereadIssue, Option.some('private provider details'))
		})
	)

	test.effect(
		'defers rereading a pre-document video note on Gateway refusal and records its instruction once retries exhaust',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'), GONE, {transcriptFailure: REFUSAL})
			const now = DateTime.toEpochMillis(yield* DateTime.now)
			yield* server.sql`INSERT INTO notes (
				id, createdAt, requester, source, status, title, summary, text, content, url
			) VALUES (
				${FIRST}, ${now}, ${USER}, 'Website', 'ready', 'Saved video', 'Old summary', ${VIDEO}, 'Old content', ${VIDEO}
			)`
			function waitFor(predicate: (note: Note) => boolean) {
				return server.article.pipe(Stream.filter(predicate), Stream.runHead, Effect.flatMap(Effect.fromOption))
			}
			yield* TestClock.adjust('1 minute')
			const first = yield* waitFor(note => note.retries === 1)
			assert.deepStrictEqual(
				[first.status, first.retries, first.rereadIssue, Option.isSome(first.retryAt)],
				['ready', 1, Option.none(), true]
			)
			yield* TestClock.adjust('1 hour')
			const second = yield* waitFor(note => note.retries === 2)
			assert.deepStrictEqual(
				[second.status, second.retries, second.rereadIssue, Option.isSome(second.retryAt)],
				['ready', 2, Option.none(), true]
			)
			yield* TestClock.adjust('1 hour')
			const final = yield* waitFor(note => Option.isSome(note.rereadIssue))
			assert.deepStrictEqual(
				[final.status, final.retries, final.rereadIssue, final.retryAt],
				['ready', 2, Option.some(REFUSAL.message), Option.none()]
			)
		})
	)
})
