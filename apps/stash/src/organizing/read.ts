import {
	Array,
	Cache,
	Clock,
	Context,
	Duration,
	Effect,
	Exit,
	Fiber,
	Function,
	HashSet,
	Layer,
	Option,
	Predicate,
	Result,
	Schema,
	Semaphore,
	String,
	Struct,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {SqlClient, SqlSchema} from 'effect/sql'

import {pictureReader} from './pictures.ts'
import {askedOf} from './question.ts'

import {MediaError} from '#media/contract.ts'
import type {Still} from '#media/contract.ts'
import {Media} from '#media/server.ts'
import type {Inspected} from '#media/server.ts'
import {fitPictures, hasVideo, parseUrl, quoteOf, webUrl} from '#notes/content.ts'
import {Extraction, NoteAnswer, NotesError, Organization, Picture} from '#notes/contract.ts'
import type {Image, Note, NoteId} from '#notes/contract.ts'
import {Notes} from '#notes/server.ts'
import {shapeOf} from '#notes/shape.ts'
import {canonical, captureTarget, sourceOf} from '#notes/shared.ts'
import {asNotesError} from '#notes/writes.ts'
import {Linked, PictureSource, appended, canonicalOf, linksOf, renumberPictures, section} from '#sources/document.ts'
import type {Draft, Found} from '#sources/document.ts'
import {timeLimit} from '#sources/http.ts'
import {Sources} from '#sources/server.ts'
import {tikTokVideo} from '#sources/x.ts'
import {Organizer} from '#tags/server.ts'
import {Transcripts} from '#transcripts/server.ts'

// A note reads at most this many pages: its own and the ones it leads to.
const READS = 30
// The AI sees at most this many of a note's pictures: a long video's cover and all 48 of its stills.
const MODEL_PICTURES = 49

// A step a read pays for, and all it asks. A note's read keeps the step's last answer until the note is saved, so one a restart or a failure cut short takes it again instead of paying; a link read for an agent pays as it goes.
type Step = <A, I>(
	name: string,
	asked: readonly string[],
	success: Schema.Codec<A, I>,
	effect: Effect.Effect<NoInfer<A>, NotesError>
) => Effect.Effect<A, NotesError>

// How a link's video is watched: the step its words are heard by, and where its stills come from.
type Watching = {readonly step: Step; readonly stills: Media['Service']['frames']}

class Heard extends Schema.Class<Heard, {readonly brand: unique symbol}>('stash/Heard')({
	info: Schema.String,
	transcript: Schema.String
}) {}
// Where following a note's links stands: its document so far, the pages read last, and what it read.
type Following = {
	readonly draft: Draft
	readonly last: string
	readonly reads: number
	readonly seen: HashSet.HashSet<string>
}

// Why a video's page or its words could not be had.
function unheard(cause: MediaError, message = 'Stash could not hear the video.') {
	const refused = Option.contains(cause.reason, 'Refused')
	return NotesError.make({
		cause: Option.some(cause),
		message: refused ? Struct.get(cause, 'message') : message,
		reason: Option.some(refused ? 'Unavailable' : 'Unreachable')
	})
}

// Whether an address alone says that it is a video.
function namesVideo(url: string) {
	return hasVideo(url) && sourceOf(url) !== 'X'
}

function unreadablePhoto(cause = Option.none<unknown>()) {
	return NotesError.make({cause, message: 'The saved photo could not be read.', reason: Option.some('UnreadablePhoto')})
}

function isPhotoPost(url: string) {
	return sourceOf(url) === 'TikTok' && !hasVideo(url)
}

function* makeReader() {
	const digest = yield* Digest.Digest
	const linksInFlight = yield* Semaphore.make(2)
	// Pages can change between two reads, so an answer stands only for the very words it was asked with.
	const questionOf = Effect.fnUntraced(function* (parts: readonly string[]) {
		const encoded = yield* asNotesError(Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)))(parts))
		return yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(encoded))
	})
	const sources = yield* Sources
	const media = yield* Media
	const transcripts = yield* Transcripts
	const notes = yield* Notes
	const organizer = yield* Organizer
	const sql = yield* SqlClient.SqlClient
	const findAnswer = SqlSchema.findOneOption({
		Request: NoteAnswer.mapFields(Struct.pick(['noteId', 'question', 'step'])),
		Result: NoteAnswer.mapFields(Struct.pick(['answer'])),
		execute: asked =>
			sql`SELECT answer FROM ${sql(NoteAnswer.table)}
				WHERE noteId = ${asked.noteId} AND step = ${asked.step} AND question = ${asked.question}`
	})
	const keepAnswer = SqlSchema.void({
		Request: NoteAnswer.insert,
		execute: row => sql`INSERT OR REPLACE INTO ${sql(NoteAnswer.table)} ${sql.insert(row)}`
	})
	// The steps a note's read or rewriting pays for.
	function stepOf(noteId: NoteId) {
		return Effect.fnUntraced(function* (name, asked, success, ask) {
			const AnswerJson = Schema.fromJsonString(success)
			const question = yield* questionOf(asked)
			// One an older Stash kept in another form is asked for again.
			const kept = yield* findAnswer({noteId, question, step: name}).pipe(
				Effect.flatMap(Effect.fromOption),
				Effect.flatMap(row => Schema.decodeEffect(AnswerJson)(row.answer)),
				Effect.option
			)
			if (Option.isSome(kept)) return kept.value
			const given = yield* ask
			yield* Schema.encodeEffect(AnswerJson)(given).pipe(
				Effect.flatMap(answer => keepAnswer({answer, noteId, question, step: name})),
				Effect.ignore({log: 'Warn', message: 'A paid answer could not be kept'})
			)
			return given
		}) satisfies Step
	}
	// What a video says, with timestamps, and stills to see it by. A video Stash cannot hear fails the read, so a note read again keeps the transcript it had; missing stills leave the rest.
	const watch = Effect.fnUntraced(function* (
		url: string,
		video: string,
		watching: Watching,
		inspecting: Fiber.Fiber<Inspected, MediaError>
	) {
		// A post's own file is fetched at once; one its page names waits for the page.
		const opened =
			url === video ? Effect.asSome(Effect.map(Fiber.join(inspecting), Struct.get('opened'))) : Effect.succeedNone
		const [details, stills] = yield* Effect.all(
			[
				transcripts
					.read(url, Option.some(video), Fiber.join(inspecting))
					.pipe(
						Effect.mapBoth({
							onFailure: cause => unheard(cause),
							onSuccess: found =>
								Heard.make({info: found.info, transcript: Option.getOrElse(found.transcript, Function.constant(''))})
						}),
						effect => watching.step('watch', [url, video], Heard, effect)
					),
				Effect.flatMap(opened, page => watching.stills(video, page)).pipe(
					Effect.tapError(error => Effect.logWarning('No video stills', error)),
					Effect.orElseSucceed(Array.empty<Still>)
				)
			],
			{concurrency: 2}
		)
		return {info: details.info, stills, transcript: details.transcript}
	})

	// One link through its extractor, which `opened` is told of before its video is watched; a video is watched only for the note's own link, which is worth its time.
	const readLink = Effect.fnUntraced(function* (
		link: string,
		captured: string,
		options: {readonly opened: (page: Extraction) => Effect.Effect<void>; readonly watching: Option.Option<Watching>}
	) {
		const parsed = yield* sources.resolve(link)
		const isTikTok = sourceOf(parsed.href) === 'TikTok'
		// A TikTok or YouTube address says itself that it is a video, which is watched while its page is read; whether an X post has one, only the post says.
		const inspecting = yield* pipe(
			Option.liftPredicate(parsed.href, url => namesVideo(url) && (isTikTok || Option.isSome(options.watching))),
			Option.map(url => Effect.forkScoped(media.inspect(url, Option.none()))),
			Effect.transposeOption
		)
		const early = yield* pipe(
			Option.all({inspecting, watching: options.watching}),
			Option.map(use => Effect.forkScoped(watch(parsed.href, parsed.href, use.watching, use.inspecting))),
			Effect.transposeOption
		)
		const extraction = yield* pipe(
			inspecting,
			Option.filter(() => isTikTok),
			Option.match({
				onNone: () => sources.extract(parsed, captured),
				onSome: page =>
					Effect.mapBoth(Fiber.join(page), {
						onFailure: cause => unheard(cause, 'Stash could not open the video.'),
						onSuccess: found => tikTokVideo(found.media, parsed)
					})
			}),
			Effect.tap(options.opened),
			Effect.result
		)
		// Nothing of a TikTok can be had without its page.
		if (isTikTok && Result.isFailure(extraction)) return yield* extraction.failure
		const watched = yield* Option.match(early, {
			onNone: () =>
				Option.match(options.watching, {
					onNone: () => Effect.succeedNone,
					onSome: watching => {
						const url = Result.match(extraction, {onFailure: () => parsed.href, onSuccess: page => page.url})
						return pipe(
							extraction,
							Result.match({
								onFailure: () => Option.liftPredicate(url, hasVideo),
								onSuccess: page => Option.orElse(page.video, () => Option.liftPredicate(url, namesVideo))
							}),
							Option.map(found =>
								pipe(
									media.inspect(url, Option.some(found)),
									Effect.forkScoped,
									Effect.flatMap(page => watch(url, found, watching, page))
								)
							),
							Effect.transposeOption
						)
					}
				}),
			onSome: watching => Effect.asSome(Fiber.join(watching))
		})
		return yield* Result.match(extraction, {
			onFailure: error =>
				Option.match(watched, {
					onNone: () => Effect.fail(error),
					onSome: seen =>
						Effect.succeed<Found>({
							extraction: Extraction.make({
								author: Option.none(),
								image: Option.none(),
								text: '',
								title: link,
								url: canonical(parsed),
								video: Option.none()
							}),
							video: Option.some(seen)
						})
				}),
			onSuccess: page => Effect.succeed<Found>({extraction: page, video: watched})
		})
	}, Effect.scoped)

	// One round of following: the organizer picks which of the links the last pages name are worth reading, within what is left of the note's reads.
	const round = Effect.fnUntraced(function* (
		title: string,
		state: Following,
		chosen: {readonly name: string; readonly step: Step}
	) {
		const links = pipe(
			linksOf(state.last),
			Array.filter(link => Option.isSome(parseUrl(link.url)) && !HashSet.has(state.seen, canonicalOf(link.url))),
			Array.take(400)
		)
		const asked = yield* chosen.step(
			chosen.name,
			[title, `${READS - state.reads}`, ...Array.flatMap(links, link => [link.url, link.text])],
			Schema.Array(Linked),
			organizer.choose({budget: READS - state.reads, links, title})
		)
		const read = Array.getSomes(
			yield* Effect.forEach(
				asked,
				(link: Linked) =>
					pipe(
						readLink(link.url, link.url, {opened: () => Effect.void, watching: Option.none()}),
						timeLimit('1 minute', 'The linked page took too long.', Option.none()),
						Effect.tapError(error => Effect.logWarning('A linked page was not read', error)),
						Effect.option
					),
				{concurrency: 6}
			)
		)
		return {
			draft: Array.reduce(read, state.draft, (current, page) => section(current, page, {top: false})),
			last: pipe(
				read,
				Array.map(page => page.extraction.text),
				Array.join('\n\n')
			),
			reads: state.reads + asked.length,
			seen: Array.reduce(asked, state.seen, (known, link) => HashSet.add(known, canonicalOf(link.url)))
		} satisfies Following
	})

	const fetchPictures = yield* pictureReader(sources)

	// A document's pictures as the AI sees them, a copy of another only once, and which of them stands for each; one that can't be drawn is left out.
	const viewsOf = Effect.fnUntraced(function* (pictures: readonly Image[]) {
		const hashes = yield* Effect.forEach(pictures, picture => digest.digestHex(Digest.sha256, picture.bytes), {
			concurrency: 1
		})
		const firsts = Array.map(hashes, hash => Array.findFirstIndex(hashes, other => other === hash))
		const views = yield* pipe(
			firsts,
			Array.map(Option.getOrElse(Function.constant(0))),
			Array.dedupe,
			Array.take(MODEL_PICTURES),
			Effect.forEach(
				Effect.fnUntraced(
					function* (position) {
						const picture = yield* pipe(pictures, Array.get(position), Effect.fromOption)
						return Picture.make({bytes: yield* media.view(picture), position, type: 'image/webp'})
					},
					Effect.tapError(error => Effect.logWarning('The AI was not shown a picture', error)),
					Effect.option
				),
				{concurrency: 4}
			)
		)
		const shown = fitPictures(Array.getSomes(views))
		return {
			drawn: Array.map(
				firsts,
				Option.filter(first => Array.some(shown, picture => picture.position === first))
			),
			shown
		}
	})

	// What the AI writes of a document: its note, how it is filed, and the tags it was offered.
	const written = Effect.fnUntraced(function* (
		document: {readonly isPhoto: boolean; readonly markdown: string; readonly pictures: readonly Image[]},
		step: Step
	) {
		const tags = yield* notes.tags
		const views = yield* viewsOf(document.pictures)
		// A shared photo, or a post of photos, is all its note holds, so it is never filed unseen.
		if (document.isPhoto && Array.isReadonlyArrayEmpty(views.shown)) return yield* unreadablePhoto()
		const asked = askedOf(document.markdown, views.drawn)
		const pictures = Array.filter(views.shown, picture => Array.some(asked.numbers, Option.contains(picture.position)))
		const hashes = yield* Effect.forEach(pictures, picture => digest.digestHex(Digest.sha256, picture.bytes), {
			concurrency: 1
		})
		const organization = yield* step(
			'organize',
			// Its answer files by the tags there are, so one given before another was added is not taken again.
			[asked.markdown, ...hashes, ...Array.map(tags, Struct.get('name'))],
			Organization,
			organizer.organize({document: asked.markdown, pictures, tags})
		)
		// It places only what it was shown.
		return Organization.make({
			...Struct.omit(organization, []),
			note: renumberPictures(organization.note, asked.numbers)
		})
	})

	// The note's own words and saved photo, or its link read whole with the pages it leads to.
	const documentOf = Effect.fnUntraced(function* (
		note: Note,
		step: Step,
		// Told of the page as soon as it is read, and of the document as it grows.
		show: {
			readonly draft: (draft: Draft) => Effect.Effect<void>
			readonly page: (page: Extraction) => Effect.Effect<void>
		}
	) {
		const comment = String.trim(note.text)
		if (Option.isSome(note.file)) {
			const photo = yield* Effect.mapError(notes.picture(note.id, 0), cause => unreadablePhoto(Option.some(cause)))
			return {
				author: Option.none<string>(),
				isPhoto: true,
				markdown: pipe([comment, '![The saved photo](picture:0)'], Array.filter(String.isNonEmpty), Array.join('\n\n')),
				sources: [PictureSource.cases.Made.make({bytes: photo.image.bytes, type: 'image/jpeg'})]
			}
		}
		const link = Option.getOrUndefined(note.url)
		if (Predicate.isUndefined(link)) {
			return {author: Option.none<string>(), isPhoto: false, ...appended({markdown: '', sources: []}, comment)}
		}
		// Every link leaves the shared words whole, as the stored URL is cleaned of its tracking query, so none leaves a stray `?s=12` behind.
		const shared = appended({markdown: '', sources: []}, quoteOf(comment))
		const main = yield* readLink(
			link,
			Option.getOrElse(note.openUrl, () => captureTarget(note.text) ?? link),
			{
				opened: page =>
					Effect.andThen(
						show.page(page),
						show.draft(section(shared, {extraction: page, video: Option.none()}, {top: true}))
					),
				watching: Option.some({step, stills: media.frames})
			}
		)
		const start = section(shared, main, {top: true})
		yield* show.draft(start)
		// Two rounds: the links of the post, then the links of the pages it led to.
		const first = yield* round(
			main.extraction.title,
			{
				draft: start,
				last: start.markdown,
				reads: 1,
				seen: HashSet.fromIterable([canonicalOf(link), canonicalOf(main.extraction.url)])
			},
			{name: 'choose links', step}
		)
		yield* show.draft(first.draft)
		const followed = yield* round(main.extraction.title, first, {name: 'choose further links', step})
		return {author: main.extraction.author, isPhoto: isPhotoPost(main.extraction.url), ...followed.draft}
	})

	// A link read for an agent, who waits at most 40 seconds from asking for the stills, a queue included: 35 for them to come and 5 for a download that has to be killed. The words are worth more.
	const readFor = Effect.fnUntraced(function* (link: URL, asked: number, options: {textOnly: boolean}) {
		const found = yield* readLink(link.href, link.href, {
			opened: () => Effect.void,
			watching: Option.some({
				step: (_name, _asked, _success, effect) => effect,
				stills: options.textOnly
					? () => Effect.succeed([])
					: Effect.fnUntraced(function* (video, opened) {
							return yield* Effect.timeoutOrElse(media.frames(video, opened), {
								duration: Duration.millis(asked + 35_000 - (yield* Clock.currentTimeMillis)),
								orElse: () => Effect.fail(MediaError.make({message: 'The stills took too long for an answer.'}))
							})
						})
			})
		})
		const draft = section({markdown: '', sources: []}, found, {textOnly: options.textOnly, top: true})
		if (options.textOnly) return {...draft, pictures: Array.empty<Image>()}
		return yield* fetchPictures(
			() => Effect.succeed(draft),
			() => Effect.void
		)
	}, Semaphore.withPermit(linksInFlight))
	// What agents were answered, kept ten minutes. A long answer is asked for piece by piece, and the pieces of two reads would not fit together: stills that came for one alone move every word after them.
	function answersFor(options: {textOnly: boolean}) {
		return Cache.makeWith(
			Effect.fnUntraced(function* (link: string) {
				return yield* readFor(yield* webUrl(link), yield* Clock.currentTimeMillis, options)
			}),
			{capacity: 4, timeToLive: exit => (Exit.isSuccess(exit) ? Duration.minutes(10) : Duration.zero)}
		)
	}
	const whole = yield* answersFor({textOnly: false})
	const words = yield* answersFor({textOnly: true})

	return {
		// Text offsets differ when stills or unavailable pictures are left out.
		readUrl: Effect.fn('Notes.readUrl')(function* (input: {textOnly: boolean; url: string}) {
			const answers = input.textOnly ? words : whole
			yield* Effect.annotateCurrentSpan({kept: yield* Cache.has(answers, input.url), textOnly: input.textOnly})
			return yield* Cache.get(answers, input.url)
		}),
		// Reads a note whole and files it, unless its words changed meanwhile; what an earlier read made of it stands until every part has succeeded.
		readWhole: Effect.fn('Notes.readWhole')(function* (note: Note) {
			const step = stepOf(note.id)
			// A save never read shows its page's own title and picture until its note is written; one read again keeps what it has.
			const fresh = Option.isNone(note.readAt) && Option.isNone(note.file)
			const shown = Effect.ignore({log: 'Warn', message: 'A save could not be shown before its note'})
			const document = yield* fetchPictures(
				draft =>
					documentOf(note, step, {
						draft,
						page: Effect.fnUntraced(function* (page) {
							const title = pipe(
								page.opening,
								Option.filter(String.isNonEmpty),
								Option.getOrElse(Function.constant(page.title)),
								String.slice(0, 200)
							)
							if (fresh && String.isNonEmpty(title)) yield* shown(notes.entitle(note.id, title))
						})
					}),
				Effect.fnUntraced(function* (pictures) {
					if (fresh) yield* shown(notes.illustrate(note, pictures))
				})
			)
			yield* notes.read(note.id, {
				author: document.author,
				document: document.markdown,
				organization: yield* written(document, step),
				// A shared photo is saved already.
				pictures: Option.isSome(note.file) ? [] : document.pictures,
				text: note.text
			})
			yield* Effect.annotateCurrentSpan({pictures: document.pictures.length})
		}),
		// Writes the note of one read before Stash wrote any, from what is stored: no site is asked. One that fails keeps what it had.
		rewrite: Effect.fn('Notes.rewrite')(function* (id: NoteId) {
			const note = yield* notes.get(id)
			const pictures = yield* notes.pictures(id)
			yield* Effect.annotateCurrentSpan({'note.id': id, pictures: pictures.length})
			const document = {
				isPhoto: Option.isSome(note.file) || Option.exists(note.url, isPhotoPost),
				markdown: yield* Effect.fromOption(note.document, () => NotesError.make({message: 'The note was never read.'})),
				pictures
			}
			yield* notes.rewrite(id, {
				organization: yield* written(document, stepOf(id)),
				shapes: Array.map(pictures, picture => shapeOf(picture.bytes))
			})
		})
	}
}

// Reads notes whole and links for agents, through the same extractors.
export class Reader extends Context.Service<
	Reader,
	ReturnType<typeof makeReader> extends Generator<unknown, infer Made> ? Made : never
>()('@deslop/stash/organizing/read/Reader') {
	static readonly layer = Layer.provide(Layer.effect(this, Effect.gen(makeReader)), Digest.layerWebCrypto)
}
