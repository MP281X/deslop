import {
	Number,
	Array,
	Cache,
	Clock,
	Context,
	Duration,
	Effect,
	Exit,
	FileSystem,
	Function,
	HashSet,
	Layer,
	Option,
	Order,
	Path,
	Predicate,
	Record,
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

import {MediaError} from '#media/contract.ts'
import type {Still} from '#media/contract.ts'
import {Media} from '#media/server.ts'
import {fitPictures, hasVideo, parseUrl, quoteOf, webUrl} from '#notes/content.ts'
import {Extraction, NoteAnswer, NoteId, NotesError, Organization, Picture, TagName} from '#notes/contract.ts'
import type {Image, Note} from '#notes/contract.ts'
import {Notes} from '#notes/server.ts'
import {canonical, captureTarget, sourceOf, UNCONFIRMED} from '#notes/shared.ts'
import {asNotesError} from '#notes/writes.ts'
import {Linked, PictureSource, appended, canonicalOf, linksOf, section} from '#sources/document.ts'
import type {Draft, Found} from '#sources/document.ts'
import {timeLimit} from '#sources/http.ts'
import {Sources} from '#sources/server.ts'
import {Organizer, Spent} from '#tags/server.ts'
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
class Chosen extends Schema.Class<Chosen, {readonly brand: unique symbol}>('stash/Chosen')({
	chosen: Schema.Array(Linked),
	spent: Spent
}) {}
class Organized extends Schema.Class<Organized, {readonly brand: unique symbol}>('stash/Organized')({
	organization: Organization,
	spent: Spent
}) {}

// Where following a note's links stands: its document so far, the pages read last, and what it read and spent.
type Following = {
	readonly draft: Draft
	readonly last: string
	readonly reads: number
	readonly seen: HashSet.HashSet<string>
	readonly spent: Spent
}

function unreadablePhoto(cause = Option.none<unknown>()) {
	return NotesError.make({cause, message: 'The saved photo could not be read.', reason: Option.some('UnreadablePhoto')})
}

function* makeReader() {
	const digest = yield* Digest.Digest
	const linksInFlight = yield* Semaphore.make(2)
	// Pages can change between two reads, so an answer stands only for the very words it was asked with.
	const questionOf = Effect.fnUntraced(function* (parts: readonly string[]) {
		const encoded = yield* asNotesError(Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)))(parts))
		return yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(encoded))
	})
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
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
	const filedUnder = SqlSchema.findAll({
		Request: NoteId,
		Result: Schema.Struct({tag: TagName}),
		execute: id => sql`SELECT tag FROM note_tags WHERE noteId = ${id} ORDER BY position`
	})

	// What a video says, with timestamps, and stills to see it by. A video Stash cannot hear fails the read, so a note read again keeps the transcript it had; missing stills leave the rest.
	const watch = Effect.fnUntraced(function* (url: string, video: string, watching: Watching) {
		const [details, stills] = yield* Effect.all(
			[
				transcripts.read(url, Option.some(video)).pipe(
					Effect.mapBoth({
						onFailure: cause => {
							if (Option.contains(cause.reason, 'Unconfirmed')) {
								return NotesError.make({
									cause: Option.some(cause),
									message: UNCONFIRMED,
									reason: Option.some('Unconfirmed')
								})
							}
							const refused = Option.contains(cause.reason, 'Refused')
							return NotesError.make({
								cause: Option.some(cause),
								message: refused ? Struct.get(cause, 'message') : 'Stash could not hear the video.',
								reason: Option.some(refused ? 'Unavailable' : 'Unreachable')
							})
						},
						onSuccess: found =>
							Heard.make({info: found.info, transcript: Option.getOrElse(found.transcript, Function.constant(''))})
					}),
					effect => watching.step('watch', [url, video], Heard, effect)
				),
				watching.stills(video).pipe(
					Effect.tapError(error => Effect.logWarning('No video stills', error)),
					Effect.orElseSucceed(Array.empty<Still>)
				)
			],
			{concurrency: 2}
		)
		return {info: details.info, stills, transcript: details.transcript}
	}, Effect.scoped)

	// One link through its extractor; a video is watched only for the note's own link, which is worth its time.
	const readLink = Effect.fnUntraced(function* (
		link: string,
		captured: string,
		options: {readonly watching: Option.Option<Watching>}
	) {
		const parsed = yield* webUrl(link)
		const extraction = yield* Effect.result(sources.extract(link, captured))
		const watched = yield* Option.match(options.watching, {
			onNone: () => Effect.succeedNone,
			onSome: watching => {
				const url = Result.match(extraction, {onFailure: () => link, onSuccess: page => page.url})
				return pipe(
					extraction,
					Result.match({
						onFailure: () => Option.liftPredicate(link, hasVideo),
						onSuccess: page =>
							Option.orElse(page.video, () =>
								Option.liftPredicate(page.url, () => hasVideo(page.url) && sourceOf(page.url) !== 'X')
							)
					}),
					Option.match({onNone: () => Effect.succeedNone, onSome: found => Effect.asSome(watch(url, found, watching))})
				)
			}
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
	})

	// One round of following: the organizer picks which of the links the last pages name are worth reading, within what is left of the note's reads.
	const round = Effect.fnUntraced(function* (
		title: string,
		state: Following,
		chosen: {readonly name: string; readonly step: Step}
	) {
		const links = pipe(
			linksOf(state.last),
			Array.filter(link => Option.isSome(parseUrl(link.url)) && !HashSet.has(state.seen, canonicalOf(link.url))),
			Array.take(150)
		)
		const asked = yield* chosen.step(
			chosen.name,
			[title, `${READS - state.reads}`, ...Array.flatMap(links, link => [link.url, link.text])],
			Chosen,
			Effect.map(organizer.choose({budget: READS - state.reads, links, title}), found => Chosen.make(found))
		)
		const read = Array.getSomes(
			yield* Effect.forEach(
				asked.chosen,
				(link: Linked) =>
					pipe(
						readLink(link.url, link.url, {watching: Option.none()}),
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
			reads: state.reads + asked.chosen.length,
			seen: Array.reduce(asked.chosen, state.seen, (known, link) => HashSet.add(known, canonicalOf(link.url))),
			spent: Spent.sum(state.spent, asked.spent)
		} satisfies Following
	})

	const fetchPictures = yield* pictureReader(sources)

	// A document's pictures as the AI sees them, each with its words; one that can't be drawn is left out.
	const viewsOf = Effect.fnUntraced(function* (document: {
		readonly markdown: string
		readonly pictures: readonly Image[]
	}) {
		const labels = pipe(
			Array.fromIterable(String.matchAll(document.markdown, /!\[(?<label>[^\]]*)\]\(picture:(?<position>\d+)\)/gu)),
			Array.reverse,
			Record.fromIterableWith(match => [match.groups?.['position'] ?? '', match.groups?.['label'] ?? ''])
		)
		const views = yield* pipe(
			document.pictures,
			Array.take(MODEL_PICTURES),
			Effect.forEach(
				Effect.fnUntraced(
					function* (picture, position) {
						const label = pipe(
							Record.get(labels, `${position}`),
							Option.filter(String.isNonEmpty),
							Option.getOrElse(() => `Picture ${Number.increment(position)}`)
						)
						return Picture.make({bytes: yield* media.view(picture), label, type: 'image/webp'})
					},
					Effect.tapError(error => Effect.logWarning('The AI was not shown a picture', error)),
					Effect.option
				),
				{concurrency: 4}
			)
		)
		return fitPictures(Array.getSomes(views))
	})

	// The note's own words and saved photo, or its link read whole with the pages it leads to.
	const documentOf = Effect.fnUntraced(function* (note: Note, step: Step) {
		const comment = String.trim(note.text)
		if (Option.isSome(note.file)) {
			const photo = yield* Effect.mapError(fs.readFile(path.join(notes.directories.images, note.id)), cause =>
				unreadablePhoto(Option.some(cause))
			)
			return {
				author: Option.none<string>(),
				draft: {
					markdown: pipe(
						[comment, '![The saved photo](picture:0)'],
						Array.filter(String.isNonEmpty),
						Array.join('\n\n')
					),
					sources: [PictureSource.cases.Made.make({bytes: photo, type: 'image/jpeg'})]
				},
				spent: Spent.none
			}
		}
		const link = Option.getOrUndefined(note.url)
		if (Predicate.isUndefined(link)) {
			return {author: Option.none<string>(), draft: appended({markdown: '', sources: []}, comment), spent: Spent.none}
		}
		const main = yield* readLink(
			link,
			Option.getOrElse(note.openUrl, () => captureTarget(note.text) ?? link),
			{watching: Option.some({step, stills: media.frames})}
		)
		const start = section(
			// Every link leaves the shared words whole, as the stored URL is cleaned of its tracking query, so none leaves a stray `?s=12` behind.
			appended({markdown: '', sources: []}, quoteOf(comment)),
			main,
			{top: true}
		)
		// Two rounds: the links of the post, then the links of the pages it led to.
		const first = yield* round(
			main.extraction.title,
			{
				draft: start,
				last: start.markdown,
				reads: 1,
				seen: HashSet.fromIterable([canonicalOf(link), canonicalOf(main.extraction.url)]),
				spent: Spent.none
			},
			{name: 'choose links', step}
		)
		const followed = yield* round(main.extraction.title, first, {name: 'choose further links', step})
		return {author: main.extraction.author, draft: followed.draft, spent: followed.spent}
	})

	// A link read for an agent, who waits at most 40 seconds from asking for the stills, a queue included: 35 for them to come and 5 for a download that has to be killed. The words are worth more.
	const readFor = Effect.fnUntraced(function* (link: URL, asked: number) {
		const found = yield* readLink(link.href, link.href, {
			watching: Option.some({
				step: (_name, _asked, _success, effect) => effect,
				stills: Effect.fnUntraced(function* (video) {
					return yield* Effect.timeoutOrElse(media.frames(video), {
						duration: Duration.millis(asked + 35_000 - (yield* Clock.currentTimeMillis)),
						orElse: () =>
							Effect.fail(MediaError.make({message: 'The stills took too long for an answer.', reason: Option.none()}))
					})
				})
			})
		})
		// Said first, so a long answer's first piece says it.
		const missing = Option.exists(found.video, video => Array.isReadonlyArrayEmpty(video.stills))
		return yield* fetchPictures(
			section(
				{markdown: missing ? '_The stills of this video are missing: they could not be fetched._' : '', sources: []},
				found,
				{top: true}
			)
		)
	}, Semaphore.withPermit(linksInFlight))
	// What agents were answered, kept ten minutes. A long answer is asked for piece by piece, and the pieces of two reads would not fit together: stills that came for one alone move every word after them.
	const answers = yield* Cache.makeWith(
		Effect.fnUntraced(function* (link: string) {
			return yield* readFor(yield* webUrl(link), yield* Clock.currentTimeMillis)
		}),
		{capacity: 4, timeToLive: exit => (Exit.isSuccess(exit) ? Duration.minutes(10) : Duration.zero)}
	)

	return {
		// A link read through the same extractors as a note, its pictures fetched, nothing saved.
		readUrl: Effect.fn('Notes.readUrl')(function* (link: string) {
			yield* Effect.annotateCurrentSpan({kept: yield* Cache.has(answers, link)})
			return yield* Cache.get(answers, link)
		}),
		// Reads a note whole and files it, unless it changed since that version; nothing of the note changes until every part has succeeded.
		readWhole: Effect.fn('Notes.readWhole')(function* (note: Note, version: number) {
			const step: Step = Effect.fnUntraced(function* (name, asked, success, ask) {
				const AnswerJson = Schema.fromJsonString(success)
				const question = yield* questionOf(asked)
				// One an older Stash kept in another form is asked for again.
				const kept = yield* findAnswer({noteId: note.id, question, step: name}).pipe(
					Effect.flatMap(Effect.fromOption),
					Effect.flatMap(row => Schema.decodeEffect(AnswerJson)(row.answer)),
					Effect.option
				)
				if (Option.isSome(kept)) return kept.value
				const given = yield* ask
				yield* Schema.encodeEffect(AnswerJson)(given).pipe(
					Effect.flatMap(answer => keepAnswer({answer, noteId: note.id, question, step: name})),
					Effect.ignore({log: 'Warn', message: 'A paid answer could not be kept'})
				)
				return given
			})
			const found = yield* documentOf(note, step)
			const document = yield* fetchPictures(found.draft)
			const tags = yield* Effect.mapError(notes.tagEntries(), cause =>
				NotesError.make({
					cause: Option.some(cause),
					message: 'The tags in use could not be read.',
					reason: Option.none()
				})
			)
			const pictures = yield* viewsOf(document)
			// A shared photo is all its note holds, so it is never filed unseen.
			if (Option.isSome(note.file) && Array.isReadonlyArrayEmpty(pictures)) return yield* unreadablePhoto()
			const hashes = yield* Effect.forEach(pictures, picture => digest.digestHex(Digest.sha256, picture.bytes), {
				concurrency: 1
			})
			const organized = yield* step(
				'organize',
				// Its answer files by the tags in use, so one given before a tag was folded away or split is not taken again.
				[document.markdown, ...hashes, ...pipe(tags, Array.map(Struct.get('name')), Array.sort(Order.String))],
				Organized,
				Effect.map(organizer.organize({document: document.markdown, pictures, tags}), answer => Organized.make(answer))
			)
			const spent = Spent.sum(found.spent, organized.spent)
			yield* notes.read(note.id, {
				author: found.author,
				document: document.markdown,
				// A note read again keeps the tags it was filed under; only a new save is filed by the organizer.
				organization: pipe(
					yield* asNotesError(filedUnder(note.id)),
					Array.map(Struct.get('tag')),
					Array.match({
						onEmpty: () => organized.organization,
						onNonEmpty: kept =>
							Organization.make({
								...Struct.omit(organized.organization, ['definitions', 'tags']),
								definitions: [],
								tags: kept
							})
					})
				),
				pictures: document.pictures,
				version
			})
			yield* Effect.annotateCurrentSpan({
				dollars: Spent.dollars(spent),
				inputTokens: spent.input,
				outputTokens: spent.output,
				pictures: document.pictures.length
			})
			yield* Effect.annotateLogs(Effect.logInfo('Note read whole'), {
				dollars: Spent.dollars(spent).toFixed(4),
				inputTokens: spent.input,
				note: note.id,
				outputTokens: spent.output,
				pictures: document.pictures.length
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
