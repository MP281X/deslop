import {
	Number,
	Array,
	Context,
	Effect,
	FileSystem,
	Function,
	HashSet,
	Layer,
	Option,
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

import type {UserId} from '@deslop/runtime/shared/auth'

import {pictureReader} from './pictures.ts'

import type {Still} from '#media/contract.ts'
import {Media} from '#media/server.ts'
import {commentOf, fitPictures, hasVideo, parseUrl, webUrl} from '#notes/content.ts'
import {Extraction, NoteId, NotesError, Organization, Picture, TagName} from '#notes/contract.ts'
import type {Note} from '#notes/contract.ts'
import {coverName} from '#notes/cover.ts'
import {Notes} from '#notes/server.ts'
import {canonical, captureTarget, sourceOf, UNCONFIRMED} from '#notes/shared.ts'
import {asNotesError} from '#notes/writes.ts'
import {timedRead} from '#organizing/timed-read.ts'
import {Linked, PictureSource, appended, canonicalOf, linksOf, section} from '#sources/document.ts'
import type {Draft, Found} from '#sources/document.ts'
import {timeLimit} from '#sources/http.ts'
import {Sources} from '#sources/server.ts'
import {Organizer, Spent} from '#tags/server.ts'
import {Transcripts} from '#transcripts/server.ts'

// A note reads at most this many pages: its own and the ones it leads to.
const READS = 30

// A step a read pays for, named within the read. A note's read journals each one, so a read a restart cut short takes the answers it already paid for; a link read for an agent pays as it goes.
export type Step = <A, I>(
	name: string,
	success: Schema.Codec<A, I>,
	effect: Effect.Effect<NoInfer<A>, NotesError>
) => Effect.Effect<A, NotesError>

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

function* makeReader() {
	const digest = yield* Digest.Digest
	const linksInFlight = yield* Semaphore.make(2)
	// External pages can change between restarts. Replay a paid answer only against the inputs it saw.
	const activityName = Effect.fnUntraced(function* (name: string, parts: readonly string[]) {
		const encoded = yield* asNotesError(Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)))(parts))
		return `${name}/${yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(encoded))}`
	})
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const sources = yield* Sources
	const media = yield* Media
	const transcripts = yield* Transcripts
	const notes = yield* Notes
	const organizer = yield* Organizer
	const sql = yield* SqlClient.SqlClient
	const filedUnder = SqlSchema.findAll({
		Request: NoteId,
		Result: Schema.Struct({tag: TagName}),
		execute: id => sql`SELECT tag FROM note_tags WHERE noteId = ${id} ORDER BY position`
	})

	// What a video says, with timestamps, and stills to see it by. A video Stash cannot hear fails the read, so a note read again keeps the transcript it had; missing stills leave the rest.
	const watch = Effect.fnUntraced(function* (userId: UserId, url: string, video: string, step: Step) {
		const name = yield* activityName('watch', [url, video])
		const budget = yield* media.budget
		const [details, stills] = yield* Effect.all(
			[
				transcripts.read(budget, userId, url, Option.some(video)).pipe(
					Effect.flatMap(found =>
						Effect.map(
							found.transcript(() => Effect.void),
							answer => Heard.make({info: found.info, transcript: Option.getOrElse(answer.text, Function.constant(''))})
						)
					),
					Effect.mapError(cause => {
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
					}),
					effect => step(name, Heard, effect)
				),
				media.frames(budget, video).pipe(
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
		userId: UserId,
		link: string,
		captured: string,
		options: {readonly watching: Option.Option<Step>}
	) {
		const parsed = yield* webUrl(link)
		const extraction = yield* timedRead(link, Effect.result(sources.extract(link, captured)))
		const watched = yield* Option.match(options.watching, {
			onNone: () => Effect.succeedNone,
			onSome: step => {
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
					Option.match({
						onNone: () => Effect.succeedNone,
						onSome: found => Effect.asSome(watch(userId, url, found, step))
					})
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
		userId: UserId,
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
			yield* activityName(chosen.name, [
				title,
				`${READS - state.reads}`,
				...Array.flatMap(links, link => [link.url, link.text])
			]),
			Chosen,
			Effect.map(organizer.choose(userId, {budget: READS - state.reads, links, title}), found => Chosen.make(found))
		)
		const read = Array.getSomes(
			yield* Effect.forEach(
				asked.chosen,
				(link: Linked) =>
					pipe(
						readLink(userId, link.url, link.url, {watching: Option.none()}),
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

	// The note's own words and saved photo, or its link read whole with the pages it leads to.
	const documentOf = Effect.fnUntraced(function* (note: Note, step: Step) {
		const comment = String.trim(note.text)
		if (Option.isSome(note.file)) {
			const photo = yield* Effect.mapError(
				fs.readFile(path.join(notes.directories.images, coverName(note.id, 'original'))),
				cause =>
					NotesError.make({
						cause: Option.some(cause),
						message: 'The saved photo could not be read.',
						reason: Option.some('UnreadablePhoto')
					})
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
			note.requester,
			link,
			Option.getOrElse(note.openUrl, () => captureTarget(note.text) ?? link),
			{watching: Option.some(step)}
		)
		const start = section(
			appended(
				{markdown: '', sources: []},
				pipe(
					// Every link leaves the shared words whole, as the stored URL is cleaned of its tracking query, so none leaves a stray `?s=12` behind.
					Option.liftPredicate(commentOf(comment), String.isNonEmpty),
					Option.map(words => `> ${words}`),
					Option.getOrElse(Function.constant(''))
				)
			),
			main,
			{top: true}
		)
		// Two rounds: the links of the post, then the links of the pages it led to.
		const first = yield* round(
			note.requester,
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
		const followed = yield* round(note.requester, main.extraction.title, first, {name: 'choose further links', step})
		return {author: main.extraction.author, draft: followed.draft, spent: followed.spent}
	})

	return {
		// A link read through the same extractors as a note, its pictures fetched, nothing saved.
		readUrl: Effect.fn('Notes.readUrl')(function* (userId: UserId, link: string) {
			const url = yield* webUrl(link)
			return yield* fetchPictures(
				section(
					{markdown: '', sources: []},
					yield* readLink(userId, url.href, url.href, {watching: Option.some((_name, _success, effect) => effect)}),
					{top: true}
				)
			)
		}, Semaphore.withPermit(linksInFlight)),
		// Reads a note whole and files it, each paid step and the save through `step`; nothing of the note changes until every part has succeeded.
		readWhole: Effect.fn('Notes.readWhole')(function* (note: Note, step: Step, version: number) {
			const found = yield* documentOf(note, step)
			const document = yield* fetchPictures(found.draft)
			const tags = yield* Effect.mapError(notes.tagEntries(), cause =>
				NotesError.make({
					cause: Option.some(cause),
					message: 'The tags in use could not be read.',
					reason: Option.none()
				})
			)
			const labels = pipe(
				Array.fromIterable(String.matchAll(document.markdown, /!\[(?<label>[^\]]*)\]\(picture:(?<position>\d+)\)/gu)),
				Array.reverse,
				Record.fromIterableWith(match => [match.groups?.['position'] ?? '', match.groups?.['label'] ?? ''])
			)
			const pictures = fitPictures(
				Array.map(document.pictures, (picture, position) =>
					Picture.make({
						bytes: picture.bytes,
						label: pipe(
							Record.get(labels, `${position}`),
							Option.filter(String.isNonEmpty),
							Option.getOrElse(() => `Picture ${Number.increment(position)}`)
						),
						type: picture.type
					})
				)
			)
			const hashes = yield* Effect.forEach(pictures, picture => digest.digestHex(Digest.sha256, picture.bytes), {
				concurrency: 1
			})
			const organized = yield* step(
				yield* activityName('organize', [document.markdown, ...hashes]),
				Organized,
				Effect.map(organizer.organize(note.requester, {document: document.markdown, pictures, tags}), answer =>
					Organized.make(answer)
				)
			)
			const spent = Spent.sum(found.spent, organized.spent)
			yield* step(
				'save',
				Schema.Void,
				Effect.gen(function* () {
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
				})
			)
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
