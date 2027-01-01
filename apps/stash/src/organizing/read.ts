import {
	Array,
	Cache,
	Clock,
	Duration,
	Effect,
	Exit,
	Fiber,
	Function,
	HashSet,
	Option,
	Predicate,
	RcMap,
	Result,
	Schema,
	Scope,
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
import {commentsOf, fitPictures, hasVideo, parseUrl, quoteOf, webUrl} from '#notes/content.ts'
import {Extraction, NoteAnswer, NotesError, Organization, Picture} from '#notes/contract.ts'
import type {Image, Note} from '#notes/contract.ts'
import {Notes} from '#notes/server.ts'
import {canonical, captureTarget, captureUrl, sourceOf} from '#notes/shared.ts'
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

// How a link's video is watched: the step its words are heard by, and how long its stills are waited for.
type Watching = {
	readonly step: Step
	readonly stills: (stills: Effect.Effect<readonly Still[], MediaError>) => Effect.Effect<readonly Still[], MediaError>
}

// A link as it was given, and the address it is read at.
type Asked = {readonly captured: string; readonly link: string}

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

// The link itself is opened as it was given, and named by its address without what says who shared it.
function askedAs(captured: string) {
	return {captured, link: captureUrl(captured) ?? captured} satisfies Asked
}

function askedBy(note: Note) {
	return Option.map(note.url, link => ({
		captured: Option.getOrElse(note.openUrl, () => captureTarget(note.text) ?? link),
		link
	}))
}

function unreadablePhoto(cause = Option.none<unknown>()) {
	return NotesError.make({cause, message: 'The saved photo could not be read.', reason: Option.some('UnreadablePhoto')})
}

function isPhotoPost(url: string) {
	return sourceOf(url) === 'TikTok' && !hasVideo(url)
}

export function* makeReader() {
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
	// A link opened once for everyone reading it at that moment, such as an agent and the note its read saves: where it leads, its page, and what its video says and shows, each had once and only when asked for.
	const openings = yield* RcMap.make({
		lookup: Effect.fnUntraced(function* (asked: Asked) {
			const scope = yield* Effect.scope
			// Its files stay until the last reader leaves, whoever asked first.
			function once<A, E>(effect: Effect.Effect<A, E, Scope.Scope>) {
				return Effect.cached(Effect.provideService(effect, Scope.Scope, scope))
			}
			const link = yield* sources.resolve(asked.link)
			const isTikTok = sourceOf(link.href) === 'TikTok'
			// A TikTok or YouTube address says itself that it is a video, which is watched while its page is read; whether an X post has one, only the post says.
			const named = namesVideo(link.href)
			const inspecting = yield* once(media.inspect(link.href, Option.none()))
			const page = yield* once(
				isTikTok && named
					? Effect.mapBoth(inspecting, {
							onFailure: cause => unheard(cause, 'Stash could not open the video.'),
							onSuccess: found => tikTokVideo(found.media, link)
						})
					: sources.extract(link, asked.captured)
			)
			const clipOf = Effect.fnUntraced(function* (
				url: string,
				file: string,
				inspected: Effect.Effect<Inspected, MediaError>
			) {
				// What it says, with timestamps. One Stash cannot hear fails the read, so a note read again keeps the transcript it had.
				const heard = yield* once(
					Effect.mapBoth(transcripts.read(url, file, inspected), {
						onFailure: cause => unheard(cause),
						onSuccess: found =>
							Heard.make({info: found.info, transcript: Option.getOrElse(found.transcript, Function.constant(''))})
					})
				)
				// Stills to see it by. A post's own file is fetched at once; one its page names waits for the page.
				const stills = yield* once(
					Effect.flatMap(
						url === file ? Effect.asSome(Effect.map(inspected, Struct.get('opened'))) : Effect.succeedNone,
						opened => media.frames(file, opened)
					)
				)
				return {file, heard, stills, url}
			})
			const clip = yield* once(
				Effect.gen(function* () {
					if (named) return Option.some(yield* clipOf(link.href, link.href, inspecting))
					const read = yield* Effect.option(page)
					const url = Option.match(read, {onNone: () => link.href, onSome: Struct.get('url')})
					const file = Option.match(read, {
						onNone: () => Option.liftPredicate(url, hasVideo),
						onSome: found => Option.orElse(found.video, () => Option.liftPredicate(url, namesVideo))
					})
					if (Option.isNone(file)) return Option.none()
					return Option.some(yield* clipOf(url, file.value, yield* once(media.inspect(url, file))))
				})
			)
			return {clip, link, page}
		})
	})

	// What a link's video says and shows, or none where it has no video. Missing stills leave the rest.
	const watch = Effect.fnUntraced(function* (
		opening: Effect.Success<ReturnType<typeof openings.lookup>>,
		watching: Watching
	) {
		const clip = Option.getOrUndefined(yield* opening.clip)
		if (Predicate.isUndefined(clip)) return Option.none()
		const [details, stills] = yield* Effect.all(
			[
				watching.step('watch', [clip.url, clip.file], Heard, clip.heard),
				watching.stills(clip.stills).pipe(
					Effect.tapError(error => Effect.logWarning('No video stills', error)),
					Effect.orElseSucceed(Array.empty<Still>)
				)
			],
			{concurrency: 2}
		)
		return Option.some({info: details.info, stills, transcript: details.transcript})
	})

	// One link through its extractor, which `opened` is told of; a video is watched only for the note's own link, which is worth its time.
	const readLink = Effect.fnUntraced(function* (
		asked: Asked,
		options: {readonly opened: (page: Extraction) => Effect.Effect<void>; readonly watching: Option.Option<Watching>}
	) {
		const opening = yield* RcMap.get(openings, asked)
		const watched = yield* pipe(
			options.watching,
			Option.match({onNone: () => Effect.succeedNone, onSome: watching => watch(opening, watching)}),
			Effect.forkScoped
		)
		const extraction = yield* pipe(opening.page, Effect.tap(options.opened), Effect.result)
		// Nothing of a TikTok can be had without its page.
		if (sourceOf(opening.link.href) === 'TikTok' && Result.isFailure(extraction)) return yield* extraction.failure
		const video = yield* Fiber.join(watched)
		return yield* Result.match(extraction, {
			onFailure: error =>
				Option.match(video, {
					onNone: () => Effect.fail(error),
					onSome: seen =>
						Effect.succeed<Found>({
							extraction: Extraction.make({
								author: Option.none(),
								image: Option.none(),
								text: '',
								title: asked.link,
								url: canonical(opening.link),
								video: Option.none()
							}),
							video: Option.some(seen)
						})
				}),
			onSuccess: page => Effect.succeed<Found>({extraction: page, video})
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
						readLink({captured: link.url, link: link.url}, {opened: () => Effect.void, watching: Option.none()}),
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
		const asked = Option.getOrUndefined(askedBy(note))
		if (Predicate.isUndefined(asked)) {
			return {author: Option.none<string>(), isPhoto: false, ...appended({markdown: '', sources: []}, comment)}
		}
		// The quote is text, never an input to picture extraction or link selection.
		const shared = {markdown: quoteOf(commentsOf(comment)), sources: []}
		const main = yield* readLink(asked, {
			opened: page =>
				Effect.andThen(
					show.page(page),
					show.draft(section(shared, {extraction: page, video: Option.none()}, {top: true}))
				),
			watching: Option.some({step, stills: Function.identity})
		})
		const start = section(shared, main, {top: true})
		yield* show.draft(start)
		// Two rounds: the links of the post, then the links of the pages it led to.
		const first = yield* round(
			main.extraction.title,
			{
				draft: start,
				last: String.slice(start.markdown, shared.markdown.length),
				reads: 1,
				seen: HashSet.fromIterable([canonicalOf(asked.link), canonicalOf(main.extraction.url)])
			},
			{name: 'choose links', step}
		)
		yield* show.draft(first.draft)
		const followed = yield* round(main.extraction.title, first, {name: 'choose further links', step})
		return {author: main.extraction.author, isPhoto: isPhotoPost(main.extraction.url), ...followed.draft}
	})

	// A link read for an agent, who waits at most 40 seconds from asking for the stills, a queue included: 35 for them to come and 5 for a download that has to be killed. The words are worth more.
	const readFor = Effect.fnUntraced(function* (url: string, since: number, options: {textOnly: boolean}) {
		yield* webUrl(url)
		const empty = {markdown: '', sources: []}
		const read = Effect.fnUntraced(function* (show: (draft: Draft) => Effect.Effect<void>) {
			const found = yield* readLink(askedAs(url), {
				// The video only appends sources after the article's pictures.
				opened: page =>
					options.textOnly ? Effect.void : show(section(empty, {extraction: page, video: Option.none()}, {top: true})),
				watching: Option.some({
					step: (_name, _asked, _success, effect) => effect,
					stills: options.textOnly
						? () => Effect.succeed([])
						: Effect.fnUntraced(function* (stills) {
								return yield* Effect.timeoutOrElse(stills, {
									duration: Duration.millis(since + 35_000 - (yield* Clock.currentTimeMillis)),
									orElse: () => Effect.fail(MediaError.make({message: 'The stills took too long for an answer.'}))
								})
							})
				})
			})
			return section(empty, found, {textOnly: options.textOnly, top: true})
		})
		if (options.textOnly) return {...(yield* read(() => Effect.void)), pictures: Array.empty<Image>()}
		return yield* fetchPictures(read, () => Effect.void)
	})
	// What agents were answered, kept ten minutes. A long answer is asked for piece by piece, and the pieces of two reads would not fit together: stills that came for one alone move every word after them.
	function answersFor(options: {textOnly: boolean}) {
		return Cache.makeWith(
			Effect.fnUntraced(function* (link: string) {
				// Leave room in the two minutes for a queued page and for a stopped download to release its files.
				return yield* readFor(link, yield* Clock.currentTimeMillis, options).pipe(
					timeLimit(
						'110 seconds',
						'Reading this link took too long. Check the saved note with read_note later.',
						Option.none()
					),
					Semaphore.withPermit(linksInFlight),
					timeLimit('2 minutes', 'The reader is busy. Check the saved note with read_note later.', Option.none())
				)
			}),
			{capacity: 4, timeToLive: exit => (Exit.isSuccess(exit) ? Duration.minutes(10) : Duration.zero)}
		)
	}
	const whole = yield* answersFor({textOnly: false})
	const words = yield* answersFor({textOnly: true})

	return {
		// Text offsets differ when stills or unavailable pictures are left out.
		readUrl: Effect.fn('NoteReader.readUrl')(function* (input: {textOnly: boolean; url: string}) {
			const answers = input.textOnly ? words : whole
			yield* Effect.annotateCurrentSpan({kept: yield* Cache.has(answers, input.url), textOnly: input.textOnly})
			return yield* Cache.get(answers, input.url)
		}),
		// Reads a note whole and files it, unless its words changed meanwhile; what an earlier read made of it stands until every part has succeeded.
		readWhole: Effect.fn('NoteReader.readWhole')(function* (note: Note) {
			const link = askedBy(note)
			if (Option.isSome(link)) {
				// Where its link leads may be saved already. The link stays open for the read that follows.
				const opening = yield* RcMap.get(openings, link.value)
				if (!(yield* notes.settle(note.id, opening.link.href))) return
			}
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
			// A save never read shows its page's own title and picture until its note is written; one read again keeps what it has.
			const fresh = Option.isNone(note.note) && Option.isNone(note.file)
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
		}, Effect.scoped)
	}
}
