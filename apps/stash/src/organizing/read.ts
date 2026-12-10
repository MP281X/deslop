import {
	Array,
	Context,
	DateTime,
	Effect,
	FileSystem,
	Function,
	HashSet,
	Layer,
	Option,
	Path,
	Result,
	Schema,
	String,
	pipe
} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import type {UserId} from '@deslop/runtime/shared/auth'

import type {Still} from '#media/contract.ts'
import {Media} from '#media/server.ts'
import {fitPictures, hasVideo} from '#notes/content.ts'
import {NoteId, NotesError, Organization, TagName} from '#notes/contract.ts'
import type {Image, Note} from '#notes/contract.ts'
import {coverName} from '#notes/cover.ts'
import {Notes} from '#notes/server.ts'
import {canonical, captureTarget, sourceOf} from '#notes/shared.ts'
import {asNotesError} from '#notes/writes.ts'
import {timedRead} from '#organizing/timed-read.ts'
import {Linked, PictureSource, appended, canonicalOf, linksOf, renumberPictures, section} from '#sources/document.ts'
import type {Draft, Found} from '#sources/document.ts'
import {timeLimit} from '#sources/http.ts'
import {Sources} from '#sources/server.ts'
import {Organizer, Spent, dollarsOf, nothingSpent, spentBoth} from '#tags/server.ts'
import {Transcripts} from '#transcripts/server.ts'

// A note reads at most this many pages: its own and the ones it leads to.
const READS = 30
// Pictures past this many in one note are left as their words.
const PICTURES = 400

// A step a read pays for, named within the read. A note's read journals each one, so a read a restart cut short takes the answers it already paid for; a link read for an agent pays as it goes.
export type Step = <A, I>(
	name: string,
	success: Schema.Codec<A, I>,
	effect: Effect.Effect<A, NotesError>
) => Effect.Effect<A, NotesError>

type Heard = typeof Heard.Type
const Heard = Schema.Struct({info: Schema.String, transcript: Schema.String})
type Chosen = typeof Chosen.Type
const Chosen = Schema.Struct({chosen: Schema.Array(Linked), spent: Spent})
type Organized = typeof Organized.Type
const Organized = Schema.Struct({organization: Organization, spent: Spent})

// Where following a note's links stands: its document so far, the pages read last, and what it read and spent.
type Following = {
	readonly draft: Draft
	readonly last: string
	readonly reads: number
	readonly seen: HashSet.HashSet<string>
	readonly spent: Spent
}

function* makeReader() {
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
		const budget = yield* media.budget
		const [details, stills] = yield* Effect.all(
			[
				transcripts.read(budget, userId, url, Option.some(video)).pipe(
					Effect.flatMap(found =>
						Effect.map(
							found.transcript(() => Effect.void),
							answer => ({info: found.info, transcript: Option.getOrElse(answer.text, Function.constant(''))})
						)
					),
					Effect.mapError(cause =>
						NotesError.make({
							cause: Option.some(cause),
							message: 'Stash could not hear the video.',
							reason: Option.some('Unreachable')
						})
					),
					effect => step('watch', Heard, effect)
				),
				media.frames(budget, video).pipe(
					Effect.tapError(error => Effect.logWarning('No video stills', error)),
					Effect.orElseSucceed(Array.empty<Still>)
				)
			],
			{concurrency: 2}
		)
		return {...details, stills}
	}, Effect.scoped)

	// One link through its extractor; a video is watched only for the note's own link, which is worth its time.
	const readLink = Effect.fnUntraced(function* (
		userId: UserId,
		link: string,
		captured: string,
		options: {readonly watching: Option.Option<Step>}
	) {
		const extraction = yield* timedRead(link, Effect.result(sources.extract(link, captured)))
		const watched = yield* pipe(
			Result.match(extraction, {
				onFailure: () => Option.liftPredicate(link, hasVideo),
				onSuccess: page =>
					Option.orElse(page.video, () =>
						Option.liftPredicate(page.url, () => hasVideo(page.url) && sourceOf(page.url) !== 'X')
					)
			}),
			Option.flatMap(found => Option.map(options.watching, step => ({found, step}))),
			Option.match({
				onNone: () => Effect.succeedNone,
				onSome: watching =>
					Effect.asSome(
						watch(
							userId,
							Result.match(extraction, {onFailure: () => link, onSuccess: page => page.url}),
							watching.found,
							watching.step
						)
					)
			})
		)
		return yield* Result.match(extraction, {
			onFailure: error =>
				Option.match(watched, {
					onNone: () => Effect.fail(error),
					onSome: seen =>
						Effect.succeed<Found>({
							extraction: {
								author: Option.none(),
								image: Option.none(),
								text: '',
								title: link,
								url: canonical(new URL(link)),
								video: Option.none()
							},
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
			Array.filter(link => !HashSet.has(state.seen, canonicalOf(link.url))),
			Array.take(150)
		)
		const asked = yield* chosen.step(
			chosen.name,
			Chosen,
			organizer.choose(userId, {budget: READS - state.reads, links, title})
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
			spent: spentBoth(state.spent, asked.spent)
		} satisfies Following
	})

	// Every picture fetched at full size; one that fails is left as its words.
	const fetchPictures = Effect.fnUntraced(function* (draft: Draft) {
		const fetched = yield* pipe(
			draft.sources,
			Array.take(PICTURES),
			Effect.forEach(
				Effect.fnUntraced(function* (picture: PictureSource) {
					if (PictureSource.isAnyOf(['Made'])(picture)) {
						return Option.some<Image>({bytes: picture.bytes, type: picture.type})
					}
					return yield* sources.image(picture.url).pipe(
						Effect.retry({times: 1, while: error => Option.contains(error.reason, 'Unreachable')}),
						Effect.tapError(error => Effect.logWarning('A picture was not kept', error)),
						Effect.option
					)
				}),
				{concurrency: 8}
			)
		)
		const numbers = Array.reduce(fetched, {next: 0, out: Array.empty<Option.Option<number>>()}, (state, image) =>
			Option.match(image, {
				onNone: () => ({next: state.next, out: [...state.out, Option.none<number>()]}),
				onSome: () => ({next: state.next + 1, out: [...state.out, Option.some(state.next)]})
			})
		).out
		return {markdown: renumberPictures(draft.markdown, numbers), pictures: Array.getSomes(fetched)}
	})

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
				spent: nothingSpent
			}
		}
		const link = Option.getOrUndefined(note.url)
		if (link === undefined) {
			return {author: Option.none<string>(), draft: appended({markdown: '', sources: []}, comment), spent: nothingSpent}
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
					Option.liftPredicate(String.trim(String.replaceAll(comment, link, '')), String.isNonEmpty),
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
				spent: nothingSpent
			},
			{name: 'choose links', step}
		)
		const followed = yield* round(note.requester, main.extraction.title, first, {name: 'choose further links', step})
		return {author: main.extraction.author, draft: followed.draft, spent: followed.spent}
	})

	return {
		// A link read through the same extractors as a note, its pictures fetched, nothing saved.
		readUrl: Effect.fn('Notes.readUrl')(function* (userId: UserId, link: string) {
			const url = yield* Effect.try({
				catch: cause =>
					NotesError.make({
						cause: Option.some(cause),
						message: 'The link is not a web address.',
						reason: Option.some('Invalid')
					}),
				try: () => new URL(link)
			})
			return yield* fetchPictures(
				section(
					{markdown: '', sources: []},
					yield* readLink(userId, url.href, url.href, {watching: Option.some((_name, _success, effect) => effect)}),
					{top: true}
				)
			)
		}),
		// Reads a note whole and files it, each paid step and the save through `step`; nothing of the note changes until every part has succeeded.
		readWhole: Effect.fn('Notes.readWhole')(function* (note: Note, step: Step) {
			const found = yield* documentOf(note, step)
			const document = yield* fetchPictures(found.draft)
			const tags = yield* Effect.mapError(notes.tagEntries(), cause =>
				NotesError.make({
					cause: Option.some(cause),
					message: 'The tags in use could not be read.',
					reason: Option.none()
				})
			)
			const organized = yield* step(
				'organize',
				Organized,
				organizer.organize(note.requester, {
					document: document.markdown,
					pictures: fitPictures(
						Array.map(document.pictures, (picture, position) => ({
							...picture,
							label: pipe(
								Array.fromIterable(
									String.matchAll(document.markdown, /!\[(?<label>[^\]]*)\]\(picture:(?<position>\d+)\)/gu)
								),
								Array.findFirst(match => match.groups?.['position'] === `${position}`),
								Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['label'])),
								Option.filter(String.isNonEmpty),
								Option.getOrElse(() => `Picture ${position + 1}`)
							)
						}))
					),
					tags
				})
			)
			const spent = spentBoth(found.spent, organized.spent)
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
							Array.map(row => row.tag),
							Array.match({
								onEmpty: () => organized.organization,
								onNonEmpty: kept => ({...organized.organization, definitions: [], tags: kept})
							})
						),
						pictures: document.pictures,
						readAt: yield* DateTime.now
					})
				})
			)
			yield* Effect.annotateCurrentSpan({
				dollars: dollarsOf(spent),
				inputTokens: spent.input,
				outputTokens: spent.output,
				pictures: document.pictures.length
			})
			yield* Effect.annotateLogs(Effect.logInfo('Note read whole'), {
				dollars: dollarsOf(spent).toFixed(4),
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
	static readonly layer = Layer.effect(this, Effect.gen(makeReader))
}
