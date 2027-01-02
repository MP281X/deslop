import {NodeCrypto, NodeServices} from '@effect/platform-node'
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
import {NoteReader, layerOrganizing} from './server.ts'

import {Listing} from '#listing/server.ts'
import {MediaError, MediaMetadata, Still} from '#media/contract.ts'
import {Media} from '#media/server.ts'
import {webUrl} from '#notes/content.ts'
import {Capture, Extraction, Image, NoteId, NotesError, Organization, TagName} from '#notes/contract.ts'
import {documentOf, writtenOf} from '#notes/document.ts'
import {notesToolHandlers, notesTools} from '#notes/mcp.ts'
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
		// Where a short link leads.
		readonly resolve?: Sources['Service']['resolve']
		readonly transcriptDelay?: Duration.Duration
		readonly transcriptFailure?: MediaError
		readonly view?: Media['Service']['view']
	} = {}
) {
	const reads = yield* Ref.make(Array.empty<string>())
	const images = yield* Ref.make(0)
	const inspected = yield* Ref.make(Array.empty<string>())
	const heard = yield* Ref.make(0)
	const budgets = yield* Ref.make(Array.empty<number>())
	// What happens to the notes while the next one is organized.
	const meanwhile = yield* Ref.make<Effect.Effect<unknown, NotesError>>(Effect.void)
	const offered = yield* Ref.make(Array.empty<readonly Linked[]>())
	const context = yield* Layer.build(
		layerOrganizing.pipe(
			Layer.provideMerge(Layer.provide(notesToolHandlers, NodeCrypto.layer)),
			Layer.provideMerge(Layer.mergeAll(Listing.layer, NoteReader.layer, Pages.layer)),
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
					image: Effect.fnUntraced(function* () {
						yield* Ref.update(images, Number.increment)
						return Image.make({bytes: new Uint8Array([7]), type: 'image/png'})
					}),
					resolve: options.resolve ?? webUrl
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
					inspect: Effect.fnUntraced(function* (link: string) {
						yield* Ref.update(inspected, Array.append(link))
						return {media: VIDEO_PAGE, opened: {file: 'page.json', link, proxy: Option.none()}}
					}),
					view: options.view ?? (image => Effect.succeed(new Uint8Array(image.bytes)))
				}),
				Layer.mock(Transcripts, {
					read: Effect.fnUntraced(function* () {
						yield* Ref.update(heard, Number.increment)
						if (Predicate.isNotUndefined(options.transcriptDelay)) yield* Effect.sleep(options.transcriptDelay)
						if (Predicate.isNotUndefined(options.transcriptFailure)) return yield* options.transcriptFailure
						return {info: 'Video info', transcript: Option.some('[00:00] Spoken words.\n')}
					})
				})
			])
		)
	)
	const notes = Context.get(context, Notes)
	const sql = Context.get(context, SqliteClient.SqliteClient)
	const all = Effect.map(sql`SELECT id FROM notes`.values, rows =>
		Schema.decodeUnknownSync(Schema.Array(NoteId))(Array.flatten(rows))
	)
	return {
		all,
		// The one note there is, once no other waits to join it.
		alone: sql.reactive(['notes'], all).pipe(
			Stream.filter(ids => ids.length === 1),
			Stream.runHead,
			Effect.flatMap(Effect.fromOption)
		),
		budgets,
		// What a tool answers an agent, and the words it is shown.
		call: Effect.fnUntraced(
			function* (url: string, input: {offset?: number; picture?: number; textOnly?: boolean} = {}) {
				const answers = yield* (yield* notesTools).handle('read_url', {url, ...input})
				const last = yield* Effect.flatMap(Stream.runLast(answers), Effect.fromOption)
				return yield* Schema.decodeUnknownEffect(
					Schema.Struct({id: Schema.OptionFromOptionalKey(NoteId), markdown: Schema.String})
				)(last.encodedResult)
			},

			Effect.provideContext(context)
		),
		exhausted: Effect.provideContext(exhaustedNotes, context),
		heard,
		images,
		inspected,
		listing: Context.get(context, Listing),
		meanwhile,
		notes,
		offered,
		reader: Context.get(context, NoteReader),
		reads,
		// Each automatic retry leaves the same status. Wait for the commit of that attempt.
		settled: Effect.fnUntraced(function* (retries = 0, id: NoteId = FIRST) {
			return yield* sql.reactive(['notes'], notes.get(id)).pipe(
				Stream.filter(note => note.status === 'ready' || (note.status === 'failed' && note.retries === retries)),
				Stream.runHead,
				Effect.flatMap(Effect.fromOption)
			)
		}),
		tags: Effect.map(sql`SELECT tag FROM note_tags`.values, Array.flatten)
	}
})

it.layer(NodeServices.layer)(test => {
	test.effect(
		'keeps additional addresses as words, not pages to follow, also on repeat shares',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'))
			const extra = 'https://other.example.com/docs'
			const text = `${POST}\n[Docs](${extra}) ![Chart](https://other.example.com/chart.png)`
			yield* server.notes.capture(Capture.make({id: FIRST, text}))
			const saved = yield* server.settled()
			assert.deepStrictEqual(yield* Ref.get(server.reads), [POST, DOCS])
			assert.strictEqual(yield* Ref.get(server.images), 1)
			assert.include(documentOf(saved), extra)
			const later = 'https://another.example.com/post'
			for (const suffix of ['2', '3']) {
				const capture = yield* server.notes.capture(
					Capture.make({
						id: NoteId.make(`6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c0${suffix}`),
						text: `${POST}?utm_source=share\n${later}`
					})
				)
				assert.strictEqual(capture.id, FIRST)
			}
			const read = yield* server.notes.get(FIRST)
			for (const words of [read.text, documentOf(read), Option.getOrThrow(writtenOf(read))]) {
				assert.lengthOf(String.split(words, later), 2)
				assert.include(words, extra)
			}
		})
	)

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
			assert.deepStrictEqual(yield* server.tags, ['interface'])
		})
	)

	test.effect(
		'shows a new save by its page’s own words and picture while its note is written, and that picture stays; one read again keeps what it had',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'), GONE, {opening: 'Its own words'})
			const tile = Effect.map(server.listing.list({limit: 1, offset: 0, query: '', status: Option.none()}), found =>
				Array.map(found.items, Struct.pick(['picture', 'shape', 'status', 'title']))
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
		'reads words without downloading pictures or making stills, and keeps each version for its own next piece',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'), GONE, {
				frames: () => Effect.die('Unexpected stills')
			})
			const words = yield* server.reader.readUrl({textOnly: true, url: VIDEO})
			assert.include(words.markdown, 'Spoken words.')
			assert.match(words.markdown, /^# An article\n\n\S+\n\nIntro/u)
			assert.lengthOf(words.sources, 1)
			assert.isEmpty(words.pictures)
			const article = yield* server.reader.readUrl({textOnly: true, url: POST})
			assert.strictEqual(yield* Ref.get(server.images), 0)
			const whole = yield* server.reader.readUrl({textOnly: false, url: POST})
			assert.lengthOf(whole.pictures, 1)
			assert.strictEqual(yield* server.reader.readUrl({textOnly: true, url: POST}), article)
		})
	)

	test.effect(
		'loads article pictures during speech and places stills after them',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'), GONE, {
				frames: () => Effect.succeed([Still.make({bytes: new Uint8Array([9]), seconds: Duration.zero})]),
				transcriptDelay: Duration.seconds(10)
			})
			const reading = yield* Effect.forkChild(server.reader.readUrl({textOnly: false, url: VIDEO}))
			yield* TestClock.adjust('1 second')
			assert.strictEqual(yield* Ref.get(server.images), 1)
			assert.isUndefined(reading.pollUnsafe())
			yield* TestClock.adjust('9 seconds')
			const read = yield* Fiber.join(reading)
			assert.deepStrictEqual(
				Array.map(read.pictures, image => image.bytes[0]),
				[7, 9]
			)
			assert.include(read.markdown, 'Spoken words.')
			assert.strictEqual(yield* Ref.get(server.images), 1)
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
			const reading = yield* pipe(
				[VIDEO, `${VIDEO}&t=1`, `${VIDEO}&t=2`],
				Effect.forEach(url => server.reader.readUrl({textOnly: false, url}), {concurrency: 'unbounded'}),
				Effect.forkChild({startImmediately: true})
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
			assert.strictEqual(yield* server.reader.readUrl({textOnly: false, url: VIDEO}), reads[0])

			yield* Queue.clear(asked)
			yield* server.notes.capture(Capture.make({id: FIRST, text: VIDEO}))
			yield* Queue.take(asked)
			yield* TestClock.adjust('90 seconds')
			const document = Option.getOrElse((yield* server.settled()).document, Function.constant(''))
			assert.include(document, '![Still at 00:00](picture:')
		})
	)

	test.effect(
		'releases both agent slots for a queued page within two minutes while the saved videos keep listening',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'), GONE, {
				transcriptDelay: Duration.minutes(3)
			})
			const videos = yield* pipe(
				[VIDEO, 'https://www.youtube.com/watch?v=aaaaaaaaaaa'],
				Effect.forEach(url => Effect.flip(server.call(url, {textOnly: true})), {concurrency: 'unbounded'}),
				Effect.forkChild({startImmediately: true})
			)
			yield* TestClock.adjust('1 second')
			const pageRead = yield* Effect.forkChild(server.call(DOCS, {textOnly: true}), {startImmediately: true})
			yield* TestClock.adjust('1 second')
			assert.isUndefined(pageRead.pollUnsafe())
			yield* TestClock.adjust('118 seconds')
			assert.include((yield* Fiber.join(pageRead)).markdown, 'Docs words')
			assert.lengthOf(yield* Fiber.join(videos), 2)
			yield* TestClock.adjust('61 seconds')
			const saved = yield* Effect.flatMap(server.notes.named(VIDEO), Effect.fromOption)
			assert.strictEqual((yield* server.settled(0, saved.id)).status, 'ready')
			assert.strictEqual(yield* Ref.get(server.heard), 2)
		})
	)

	test.effect(
		'saves a link an agent reads as one note from one opening of it, and no later piece brings back a deleted one',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'), GONE, {
				choose: () => [],
				frames: () => Effect.succeed([Still.make({bytes: new Uint8Array([7]), seconds: Duration.zero})]),
				// Its size is read from its header.
				view: () => Effect.succeed(new Uint8Array(32))
			})
			const first = yield* server.call(VIDEO)
			const id = Option.getOrThrow(first.id)
			const saved = yield* server.settled(0, id)
			assert.deepStrictEqual([saved.status, saved.openUrl], ['ready', Option.some(VIDEO)])
			// The video was opened, heard and read once for both.
			assert.deepStrictEqual(
				[yield* Ref.get(server.inspected), yield* Ref.get(server.heard), yield* Ref.get(server.reads)],
				[[VIDEO], 1, [VIDEO]]
			)
			const later = [{offset: 5}, {picture: 0}] as const
			for (const piece of later) assert.deepStrictEqual((yield* server.call(VIDEO, piece)).id, first.id)
			assert.deepStrictEqual((yield* server.call(`${VIDEO}&t=9`, {textOnly: true})).id, first.id)
			assert.strictEqual((yield* server.all).length, 1)
			yield* server.notes.remove(id)
			for (const piece of later) assert.deepStrictEqual((yield* server.call(VIDEO, piece)).id, Option.none())
			assert.strictEqual((yield* server.all).length, 0)
		})
	)

	test.effect(
		'keeps one note of a post an agent and a share brought by two short links, and a failed one of a link nobody can read',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(0), yield* Ref.make('interface'), GONE, {
				choose: () => [],
				resolve: link =>
					webUrl(String.includes(link, 'vm.tiktok.com') ? 'https://www.tiktok.com/@lena/video/7311' : link)
			})
			yield* server.notes.capture(Capture.make({id: FIRST, text: 'https://vm.tiktok.com/ZNaaa/'}))
			yield* server.settled()
			yield* server.call('https://vm.tiktok.com/ZNbbb/')
			assert.deepStrictEqual(yield* server.alone, [FIRST])
			assert.deepStrictEqual((yield* server.call('https://vm.tiktok.com/ZNbbb/')).id, Option.some(FIRST))
			// Words around a link are refused, not kept as a note.
			yield* Effect.flip(server.call('read https://example.com/article'))
			assert.strictEqual((yield* server.all).length, 1)
			const broken = yield* start(yield* Ref.make(2), yield* Ref.make('interface'))
			yield* Effect.flip(broken.call(POST))
			const [id] = yield* broken.all
			assert.strictEqual((yield* broken.settled(0, id ?? FIRST)).status, 'failed')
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
		'spans an overnight outage, stops after five retries and forgets a recovered save',
		Effect.fnUntraced(function* () {
			const server = yield* start(yield* Ref.make(6), yield* Ref.make('interface'))
			yield* server.notes.capture(Capture.make({id: FIRST, text: POST}))
			for (const step of [
				{attempt: 0, minutes: 10},
				{attempt: 1, minutes: 20},
				{attempt: 2, minutes: 40},
				{attempt: 3, minutes: 180},
				{attempt: 4, minutes: 540}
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
			assert.strictEqual((yield* server.settled(5)).status, 'failed')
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
		'files a note anew when it is read again, with its pictures, and leaves it as it was when its post is gone',
		Effect.fnUntraced(function* () {
			const failing = yield* Ref.make(0)
			const tag = yield* Ref.make('interface')
			const server = yield* start(failing, tag)
			yield* server.notes.capture(Capture.make({id: FIRST, text: POST}))
			const first = yield* server.settled()
			yield* Ref.set(tag, 'growth')
			yield* server.reader.readWhole(first)
			assert.deepStrictEqual((yield* server.notes.picture(FIRST, 0)).image.bytes, new Uint8Array([7]))
			assert.deepStrictEqual(yield* server.tags, ['growth'])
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
