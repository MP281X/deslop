import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Fiber,
	FileSystem,
	Function,
	Layer,
	Number,
	Option,
	Predicate,
	Queue,
	Ref,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {exhaustedNotes} from './notifications.ts'
import {Reader} from './read.ts'
import {layerOrganizing} from './server.ts'

import {Listing} from '#listing/server.ts'
import {MediaError, MediaMetadata, Still} from '#media/contract.ts'
import {Media} from '#media/server.ts'
import {webUrl} from '#notes/content.ts'
import type {Note} from '#notes/contract.ts'
import {Capture, Extraction, Image, NoteId, NotesError, Organization, TagName} from '#notes/contract.ts'
import {Runs} from '#notes/runs.ts'
import {Notes} from '#notes/server.ts'
import {Pages} from '#rules/server.ts'
import {Linked} from '#sources/document.ts'
import {Sources} from '#sources/server.ts'
import {Organizer} from '#tags/server.ts'
import {Transcripts} from '#transcripts/server.ts'

const POST = 'https://example.com/article'
const VIDEO = 'https://www.youtube.com/watch?v=USeyDcWyVCc'
const DOCS = 'https://example.com/docs'
const FIRST = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c01')
const SECOND = NoteId.make('7a2d0b63-9e1f-4d4c-8b62-3a7e8f9c0d12')
const GONE = NotesError.make({message: 'The post is gone.', reason: Option.some('Unreachable')})
const VIDEO_PAGE = Schema.decodeSync(MediaMetadata)({title: 'A video'})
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
		readonly choose?: (input: Parameters<Organizer['Service']['choose']>[0]) => Linked[]
		readonly frames?: Media['Service']['frames']
		readonly opening?: string
		readonly transcriptFailure?: MediaError
		readonly view?: Media['Service']['view']
	} = {}
) {
	const reads = yield* Ref.make(Array.empty<string>())
	const budgets = yield* Ref.make(Array.empty<number>())
	// What happens to the notes while the next one is organized.
	const meanwhile = yield* Ref.make<Effect.Effect<unknown, NotesError>>(Effect.void)
	const offered = yield* Ref.make(Array.empty<readonly Linked[]>())
	const context = yield* Layer.build(
		layerOrganizing.pipe(
			Layer.provideMerge(Layer.mergeAll(Listing.layer, Reader.layer, Pages.layer)),
			Layer.provideMerge(Notes.layer(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped())),
			Layer.provideMerge(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)),
			Layer.provideMerge(Runs.layer),
			Layer.provide([
				Layer.mock(Sources, {
					extract: Effect.fnUntraced(function* (url: URL) {
						yield* Ref.update(reads, Array.append(url.href))
						if (String.includes(url.href, 'docs')) return page(DOCS, 'Docs page', 'Docs words')
						if ((yield* Ref.getAndUpdate(failing, Number.decrement)) > 0) return yield* failure
						return Extraction.make({
							...Struct.omit(
								page(
									url.href,
									'An article',
									options.body ??
										'Intro\n\n![Chart](https://example.com/chart.png)\n\nSee [Docs](https://example.com/docs) or [Menu](https://example.com/menu).'
								),
								[]
							),
							opening: Option.fromUndefinedOr(options.opening)
						})
					}),
					image: () => Effect.succeed(Image.make({bytes: new Uint8Array([7]), type: 'image/png'})),
					resolve: webUrl
				}),
				Layer.mock(Organizer, {
					choose: Effect.fnUntraced(function* (...[input]: Parameters<Organizer['Service']['choose']>) {
						yield* Ref.update(budgets, Array.append(input.budget))
						yield* Ref.update(offered, Array.append(input.links))
						return Predicate.isNotUndefined(options.choose)
							? options.choose(input)
							: Array.filter(input.links, (link: Linked) => link.text === 'Docs')
					}),
					organize: Effect.fnUntraced(function* () {
						const name = yield* Ref.get(tag)
						yield* Effect.flatten(Ref.getAndSet(meanwhile, Effect.void))
						return Organization.make({
							definitions: [],
							lessons: [],
							note: 'Everything it says',
							summary: 'Summary',
							tags: [TagName.make(name)],
							title: 'An article'
						})
					})
				}),
				Layer.mock(Media, {
					frames: options.frames ?? (() => Effect.succeed([])),
					inspect: link => Effect.succeed({media: VIDEO_PAGE, opened: {file: 'page.json', link, proxy: Option.none()}}),
					view: options.view ?? (image => Effect.succeed(new Uint8Array(image.bytes)))
				}),
				Layer.mock(Transcripts, {
					read: () =>
						Predicate.isNotUndefined(options.transcriptFailure)
							? Effect.fail(options.transcriptFailure)
							: Effect.succeed({info: 'Video info', transcript: Option.some('[00:00] Spoken words.\n')})
				})
			])
		)
	)
	const notes = Context.get(context, Notes)
	const sql = Context.get(context, SqliteClient.SqliteClient)
	return {
		budgets,
		exhausted: Effect.provideContext(exhaustedNotes, context),
		listing: Context.get(context, Listing),
		meanwhile,
		notes,
		offered,
		reader: Context.get(context, Reader),
		reads,
		// Each automatic retry leaves the same status. Wait for the commit of that attempt.
		settled: Effect.fnUntraced(function* (retries = 0, id: NoteId = FIRST) {
			return yield* sql.reactive(['notes'], notes.get(id)).pipe(
				Stream.filter(note => note.status === 'ready' || (note.status === 'failed' && note.retries === retries)),
				Stream.runHead,
				Effect.flatMap(Effect.fromOption)
			)
		}),
		sql,
		until: (met: (note: Note) => boolean, id: NoteId = FIRST) =>
			sql.reactive(['notes'], notes.get(id)).pipe(Stream.filter(met), Stream.runHead, Effect.flatMap(Effect.fromOption))
	}
})

it.layer(NodeServices.layer)(test => {
	test.effect(
		'reads a saved link whole with its pictures in place and the links the organizer chose, and files it',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'))
			yield* server.notes.capture(Capture.make({id: FIRST, text: POST}))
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
		'shows a new save by its page’s own words and picture while its note is written, and that picture stays; one read again keeps what it had',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'), GONE, {opening: 'Its own words'})
			const tile = Effect.map(server.listing.items([FIRST]), items =>
				Array.map(items, Struct.pick(['picture', 'shape', 'status', 'title']))
			)
			const early = yield* Ref.make(yield* tile)
			yield* Ref.set(
				server.meanwhile,
				Effect.flatMap(tile, shown => Ref.set(early, shown))
			)
			yield* server.notes.capture(Capture.make({id: FIRST, text: POST}))
			const first = yield* server.settled()
			const [shown] = yield* Ref.get(early)
			assert.deepStrictEqual([shown?.status, shown?.title], ['organizing', 'Its own words'])
			assert.isTrue(Option.isSome(shown?.picture ?? Option.none()))
			const ready = yield* tile
			assert.deepStrictEqual(ready, [{...shown, status: 'ready', title: 'An article'}])
			yield* Ref.set(
				server.meanwhile,
				Effect.flatMap(tile, again => Ref.set(early, again))
			)
			yield* server.reader.readWhole(first)
			assert.deepStrictEqual(yield* Ref.get(early), ready)
		})
	)

	test.effect(
		'answers agents with the words of slow videos within 40 seconds, says the stills are missing and keeps the answer for its next piece, while a saved note waits for them',
		Effect.fnUntraced(function* () {
			const asked = yield* Queue.unbounded<string>()
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'), GONE, {
				frames: Effect.fnUntraced(function* (link: string) {
					yield* Queue.offer(asked, link)
					yield* Effect.sleep('90 seconds')
					return [Still.make({bytes: new Uint8Array([7]), seconds: Duration.zero})]
				})
			})
			// Two links are read at a time, so the third waits its turn within the same limit.
			const reading = yield* Effect.forkChild(
				Effect.forEach([VIDEO, `${VIDEO}&t=1`, `${VIDEO}&t=2`], server.reader.readUrl, {concurrency: 'unbounded'}),
				{startImmediately: true}
			)
			yield* TestClock.adjust('34 seconds')
			assert.isUndefined(reading.pollUnsafe())
			yield* TestClock.adjust('1 second')
			const reads = yield* Fiber.join(reading)
			for (const read of reads) {
				assert.match(read.markdown, /^# An article\n\n\S+\n\n_The stills of this video are missing/u)
				assert.include(read.markdown, 'Spoken words.')
			}
			// The clock stands still, so the next piece is cut from the read that was kept.
			assert.strictEqual(yield* server.reader.readUrl(VIDEO), reads[0])

			yield* Queue.clear(asked)
			yield* server.notes.capture(Capture.make({id: FIRST, text: VIDEO}))
			yield* Queue.take(asked)
			yield* TestClock.adjust('90 seconds')
			const document = Option.getOrElse((yield* server.settled()).document, Function.constant(''))
			assert.include(document, '![Still at 00:00](picture:')
		})
	)

	test.effect(
		'fails a note whose post cannot be read with the reader’s words, and Retry reads it again',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(1), yield* Ref.make('interface'))
			yield* server.notes.capture(Capture.make({id: FIRST, text: POST}))
			const failed = yield* server.settled()
			assert.deepStrictEqual([failed.status, failed.issue], ['failed', Option.some(GONE.message)])
			yield* server.notes.retry(FIRST)
			assert.strictEqual((yield* server.settled()).status, 'ready')
		})
	)

	test.effect(
		'never files a shared photo the AI could not be shown, and asks again',
		Effect.fnUntraced(function* () {
			const shrinking = yield* Ref.make(false)
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'), GONE, {
				view: Effect.fnUntraced(function* (image) {
					if (yield* Ref.get(shrinking)) return new Uint8Array(image.bytes)
					return yield* MediaError.make({message: 'Shrinking the picture took too long.'})
				})
			})
			yield* server.notes.captureFile({body: Stream.make(new Uint8Array([7])), id: FIRST, type: 'image/jpeg'})
			const failed = yield* server.settled()
			assert.deepStrictEqual([failed.status, Option.isSome(failed.retryAt)], ['failed', true])
			yield* Ref.set(shrinking, true)
			yield* TestClock.adjust('11 minutes')
			assert.strictEqual((yield* server.settled(1)).status, 'ready')
			assert.deepStrictEqual((yield* server.notes.picture(FIRST, 0)).image.bytes, new Uint8Array([7]))
		})
	)

	test.effect(
		'asks a failed note again by itself ten minutes after it failed',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(1), yield* Ref.make('interface'))
			yield* server.notes.capture(Capture.make({id: FIRST, text: POST}))
			assert.strictEqual((yield* server.settled()).status, 'failed')
			yield* TestClock.adjust('11 minutes')
			assert.strictEqual((yield* server.settled(1)).status, 'ready')
		})
	)

	test.effect(
		'asks a failed AI step again by itself, and none it already has the answer of',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'))
			yield* Ref.set(server.meanwhile, Effect.fail(NotesError.make({message: 'The AI step failed.'})))
			yield* server.notes.capture(Capture.make({id: FIRST, text: POST}))
			assert.strictEqual((yield* server.settled()).status, 'failed')
			yield* TestClock.adjust('11 minutes')
			assert.strictEqual((yield* server.settled(1)).status, 'ready')
			assert.deepStrictEqual(yield* Ref.get(server.budgets), [29, 28])
		})
	)

	test.effect(
		'writes an old note from what is stored, and leaves it as it was after three failures',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'))
			yield* server.notes.capture(Capture.make({id: FIRST, text: POST}))
			yield* server.settled()
			yield* server.sql`UPDATE notes SET note = NULL, title = 'Old'`
			for (const retries of [1, 2]) {
				yield* Ref.set(server.meanwhile, Effect.fail(NotesError.make({message: 'The AI step failed.'})))
				yield* TestClock.adjust('30 minutes')
				const kept = yield* server.until(note => note.retries === retries)
				assert.deepStrictEqual([kept.status, kept.title, kept.note], ['ready', 'Old', Option.none()])
			}
			yield* TestClock.adjust('30 minutes')
			const written = yield* server.until(note => Option.isSome(note.note))
			assert.deepStrictEqual([written.title, written.note], ['An article', Option.some('Everything it says')])
			assert.deepStrictEqual(yield* Ref.get(server.reads), [POST, DOCS])

			yield* server.sql`UPDATE notes SET note = NULL, retries = 3 WHERE id = ${FIRST}`
			yield* server.notes.capture(Capture.make({id: SECOND, text: 'Grid layouts'}))
			yield* server.settled(0, SECOND)
			yield* server.sql`UPDATE notes SET note = NULL WHERE id = ${SECOND}`
			yield* TestClock.adjust('30 minutes')
			yield* server.until(note => Option.isSome(note.note), SECOND)
			assert.isTrue(Option.isNone((yield* server.notes.get(FIRST)).note))
		})
	)

	test.effect(
		'finishes the old notes under way when the AI’s account refuses one, which counts as no failure',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'))
			for (const id of [FIRST, SECOND]) {
				yield* server.notes.capture(Capture.make({id, text: `Grid layouts ${id}`}))
				yield* server.settled(0, id)
			}
			yield* server.sql`UPDATE notes SET note = NULL`
			// The first asked is refused, while the second is being answered.
			const refusal = NotesError.make({message: 'Out of credit.', reason: Option.some('Unavailable')})
			yield* Ref.set(
				server.meanwhile,
				Effect.gen(function* () {
					yield* Ref.set(server.meanwhile, Effect.delay(Effect.void, '1 minute'))
					return yield* refusal
				})
			)
			yield* TestClock.adjust('30 minutes')
			yield* TestClock.adjust('1 minute')
			const written = yield* Effect.raceFirst(
				server.until(note => Option.isSome(note.note), FIRST),
				server.until(note => Option.isSome(note.note), SECOND)
			)
			const refused = yield* server.notes.get(written.id === FIRST ? SECOND : FIRST)
			assert.deepStrictEqual([refused.note, refused.retries], [Option.none(), 0])
		})
	)

	test.effect(
		'waits for all three failed retries and forgets a recovered save',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(4), yield* Ref.make('interface'))
			yield* server.notes.capture(Capture.make({id: FIRST, text: POST}))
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
				Array.map(yield* server.exhausted, notice => [notice.id, notice.path]),
				[[`save:${FIRST}`, Option.some(`/?tile=${FIRST}`)]]
			)
			yield* server.notes.retry(FIRST)
			assert.strictEqual((yield* server.settled()).status, 'ready')
			assert.deepStrictEqual(yield* server.exhausted, [])
		})
	)

	test.effect(
		'keeps a note under the tag it was moved to while it was read',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'))
			yield* server.notes.capture(Capture.make({id: FIRST, text: POST}))
			const first = yield* server.settled()
			// Splitting a tag moves the notes it holds.
			yield* Ref.set(
				server.meanwhile,
				pipe(
					server.sql`INSERT INTO tags (name) VALUES ('layout')`,
					Effect.andThen(server.sql`UPDATE note_tags SET tag = 'layout'`),
					Effect.mapError(() => GONE)
				)
			)
			yield* server.reader.readWhole(first)
			assert.deepStrictEqual(Array.map(yield* server.notes.tagEntries(), Struct.get('name')), ['layout'])
		})
	)

	test.effect(
		'files a new note again when the tag chosen for it was split meanwhile',
		Effect.fnUntraced(function* () {
			const tag = yield* Ref.make('interface')
			const server = yield* start(yield* Ref.make(0), tag)
			yield* server.notes.capture(Capture.make({id: SECOND, text: 'Grid layouts'}))
			yield* server.settled(0, SECOND)
			yield* Ref.set(
				server.meanwhile,
				pipe(
					server.sql`INSERT INTO tags (name) VALUES ('layout')`,
					Effect.andThen(server.sql`UPDATE note_tags SET tag = 'layout'`),
					Effect.andThen(server.sql`DELETE FROM tags WHERE name = 'interface'`),
					Effect.andThen(Ref.set(tag, 'layout')),
					Effect.mapError(() => GONE)
				)
			)
			// Another spelling of the tag it was offered is that tag.
			yield* Ref.set(tag, 'interfaces')
			yield* server.notes.capture(Capture.make({id: FIRST, text: POST}))
			assert.strictEqual((yield* server.settled()).status, 'ready')
			const tags = yield* server.notes.tagEntries()
			assert.deepStrictEqual(Array.map(tags, Struct.pick(['count', 'name'])), [{count: 2, name: 'layout'}])
		})
	)

	test.effect(
		'files a new note once when the last note under its tag is deleted meanwhile',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'))
			yield* server.notes.capture(Capture.make({id: SECOND, text: 'Grid layouts'}))
			yield* server.settled(0, SECOND)
			yield* Ref.set(server.meanwhile, server.notes.remove(SECOND))
			yield* server.notes.capture(Capture.make({id: FIRST, text: POST}))
			assert.strictEqual((yield* server.settled()).status, 'ready')
			assert.deepStrictEqual(yield* Ref.get(server.reads), [POST, DOCS])
		})
	)

	test.effect(
		'never asks a removed post again and never reports it as out of retries',
		Effect.fnUntraced(function* () {
			const removed = NotesError.make({message: 'The post was removed.', reason: Option.some('Removed')})
			const server = yield* start(yield* Ref.make(1), yield* Ref.make('interface'), removed)
			yield* server.notes.capture(Capture.make({id: FIRST, text: POST}))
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
			yield* server.notes.capture(Capture.make({id: FIRST, text: POST}))
			const first = yield* server.settled()
			yield* Ref.set(tag, 'growth')
			yield* server.reader.readWhole(first)
			assert.deepStrictEqual((yield* server.notes.picture(FIRST, 0)).image.bytes, new Uint8Array([7]))
			assert.deepStrictEqual(Array.map(yield* server.notes.tagEntries(), Struct.get('name')), ['interface'])
			yield* Ref.set(failing, 1)
			assert.strictEqual((yield* Effect.flip(server.reader.readWhole(first))).message, GONE.message)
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
			yield* server.notes.capture(Capture.make({id: FIRST, text: POST}))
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
		'preserves Gateway Refused transcription instructions as Unavailable, and keeps other media errors generic',
		Effect.fnUntraced(function* () {
			const refused = yield* start(yield* Ref.make(0), yield* Ref.make('interface'), GONE, {transcriptFailure: REFUSAL})
			yield* refused.notes.capture(Capture.make({id: FIRST, text: VIDEO}))
			const unavailable = yield* refused.settled()
			assert.deepStrictEqual(
				[unavailable.status, unavailable.failure, unavailable.issue, Option.isSome(unavailable.retryAt)],
				['failed', Option.some('Unavailable'), Option.some(REFUSAL.message), true]
			)

			const broken = yield* start(yield* Ref.make(0), yield* Ref.make('interface'), GONE, {
				transcriptFailure: MediaError.make({message: 'yt-dlp crashed'})
			})
			yield* broken.notes.capture(Capture.make({id: FIRST, text: VIDEO}))
			const transient = yield* broken.settled()
			assert.deepStrictEqual(
				[transient.status, transient.failure, transient.issue],
				['failed', Option.some('Transient'), Option.some('Stash could not hear the video.')]
			)
		})
	)
})
