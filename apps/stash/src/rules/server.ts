import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Function,
	Layer,
	Number,
	Option,
	Queue,
	Record,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {UserId} from '@deslop/runtime/shared/auth'

import {Balance, TagRow, balanceOf} from './balance.ts'
import {FOLD_UNDER, pageMarkdown, ruleChanges, tagSpelling} from './shared.ts'

import {
	Lesson,
	NamedTag,
	NoteId,
	NotesError,
	Page,
	PageRevision,
	Rule,
	RuleChange,
	RuleChangeKind,
	TagItem,
	TagName
} from '#notes/contract.ts'
import {asNotesError, asStorageNotesError} from '#notes/writes.ts'
import {Organizer} from '#tags/server.ts'

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly pages: never
	}
}

type Revision = typeof Revision.Type
const Revision = Schema.Struct({
	createdAt: Schema.DateTimeUtcFromMillis,
	revision: Schema.Int,
	rules: Schema.fromJsonString(Schema.Array(Rule))
})

// The pages of rules each tag keeps, rewritten from the lessons of the notes read since their last revision; every revision stays, and the feed is what each one changed.
export class Pages extends Context.Service<Pages>()('@deslop/stash/rules/server/Pages', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const organizer = yield* Organizer
		const signals = yield* Queue.sliding<void>(1)

		const listTags = SqlSchema.findAll({
			Request: Schema.Void,
			Result: TagRow,
			execute: () => sql`
				SELECT tags.name, tags.definition, tags.symbol, tags.createdAt, tags.writtenAt, count(*) AS count, max(notes.readAt) AS newest
				FROM tags JOIN note_tags ON note_tags.tag = tags.name JOIN notes ON notes.id = note_tags.noteId
				GROUP BY tags.name ORDER BY count DESC, tags.name
			`
		})
		// A tag's definition, while a note carries the tag.
		const definitionOf = SqlSchema.findOneOption({
			Request: TagName,
			Result: Schema.Struct({definition: NamedTag.fields.definition}),
			execute: tag => sql`
				SELECT definition FROM tags
				WHERE name = ${tag} AND EXISTS (SELECT 1 FROM note_tags WHERE note_tags.tag = tags.name)
			`
		})
		const latest = SqlSchema.findOneOption({
			Request: TagName,
			Result: Revision,
			execute: tag =>
				sql`SELECT createdAt, revision, rules FROM ${sql(PageRevision.table)} WHERE tag = ${tag} ORDER BY revision DESC LIMIT 1`
		})
		const lessonsSince = SqlSchema.findAll({
			Request: Schema.Struct({since: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis), tag: TagName}),
			Result: Schema.Struct({
				id: NoteId,
				lessons: Schema.fromJsonString(Schema.Array(Lesson)),
				readAt: Schema.DateTimeUtcFromMillis,
				title: Schema.String
			}),
			execute: request => sql`
				SELECT notes.id, notes.lessons, notes.readAt, notes.title FROM notes JOIN note_tags ON note_tags.noteId = notes.id
				WHERE note_tags.tag = ${request.tag} AND (${request.since} IS NULL OR notes.readAt > ${request.since}) AND notes.lessons IS NOT NULL
				ORDER BY notes.readAt
			`
		})
		const tagNotes = SqlSchema.findAll({
			Request: TagName,
			Result: Schema.Struct({
				id: NoteId,
				readAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis),
				summary: Schema.String,
				title: Schema.String
			}),
			execute: tag => sql`
				SELECT notes.id, notes.readAt, notes.summary, notes.title FROM notes JOIN note_tags ON note_tags.noteId = notes.id
				WHERE note_tags.tag = ${tag} ORDER BY notes.createdAt DESC
			`
		})
		const payer = SqlSchema.findOneOption({
			Request: Schema.Void,
			Result: Schema.Struct({requester: UserId}),
			execute: () => sql`SELECT requester FROM notes ORDER BY createdAt DESC LIMIT 1`
		})
		const insertChange = SqlSchema.void({
			Request: Schema.Struct({
				createdAt: Schema.DateTimeUtcFromMillis,
				heading: Schema.String,
				kind: RuleChangeKind,
				position: Schema.Int,
				revision: Schema.Int,
				rule: Schema.String,
				tag: TagName
			}),
			execute: row => sql`INSERT INTO rule_changes ${sql.insert(row)}`
		})
		const markWritten = SqlSchema.void({
			Request: Schema.Struct({name: TagName, writtenAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis)}),
			execute: request => sql`UPDATE tags SET writtenAt = ${request.writtenAt} WHERE name = ${request.name}`
		})
		const unread = SqlSchema.findOne({
			Request: Schema.Void,
			Result: Schema.Struct({count: Schema.Int}),
			execute: () =>
				sql`SELECT count(*) AS count FROM notes WHERE document IS NULL AND rereadIssue IS NULL AND status = 'ready'`
		})
		const titlesOf = SqlSchema.findAll({
			Request: Schema.Array(NoteId),
			Result: Schema.Struct({id: NoteId, title: Schema.String}),
			execute: ids => sql`SELECT id, title FROM notes WHERE id IN ${sql.in(ids)}`
		})

		const tags = asNotesError(listTags())

		// One page rewritten from the lessons read since its last revision, kept with what it changed.
		const write = Effect.fnUntraced(function* (userId: UserId, tag: TagRow) {
			const lessons = yield* asNotesError(lessonsSince({since: tag.writtenAt, tag: tag.name}))
			const newest = Array.reduce(lessons, tag.writtenAt, (most, note) =>
				Option.some(Option.match(most, {onNone: () => note.readAt, onSome: DateTime.max(note.readAt)}))
			)
			const current = Option.getOrUndefined(yield* asNotesError(latest(tag.name)))
			const before = current?.rules ?? []
			const rules = yield* Array.match(lessons, {
				onEmpty: () => Effect.succeed(before),
				onNonEmpty: found =>
					organizer.page(userId, {
						lessons: Array.map(found, note => Struct.pick(note, ['id', 'lessons', 'title'])),
						rules: before,
						tag
					})
			})
			const changes = ruleChanges(before, rules)
			const createdAt = yield* DateTime.now
			const revision = (current?.revision ?? 0) + 1
			const encoded = yield* Effect.mapError(
				Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Rule)))(rules),
				cause =>
					NotesError.make({cause: Option.some(cause), message: 'The page could not be stored.', reason: Option.none()})
			)
			const rows = Array.map(changes, (change, position) => ({...change, createdAt, position, revision, tag: tag.name}))
			yield* pipe(
				Effect.gen(function* () {
					if (!Array.isReadonlyArrayEmpty(changes) || current === undefined) {
						yield* sql`INSERT INTO ${sql(PageRevision.table)} (tag, revision, createdAt, rules) VALUES (${tag.name}, ${revision}, ${DateTime.toEpochMillis(createdAt)}, ${encoded})`
					}
					yield* Effect.forEach(rows, insertChange, {concurrency: 1, discard: true})
					yield* markWritten({name: tag.name, writtenAt: newest})
				}),
				sql.withTransaction,
				asNotesError,
				Reactivity.mutation(['pages'])
			)
		}, Effect.withSpan('Pages.write'))

		// A tag past its size splits in two.
		const split = Effect.fnUntraced(function* (
			userId: UserId,
			tag: TagRow,
			found: readonly TagRow[],
			now: DateTime.Utc
		) {
			const notes = yield* asNotesError(tagNotes(tag.name))
			const named = Array.map((yield* organizer.split(userId, {notes, tag, tags: found})).tags, half => ({
				...half,
				name: tagSpelling(half.name)
			}))
			if (named.length !== 2 || Array.some(named, half => !Schema.is(TagName)(half.name) || half.name === tag.name)) {
				return yield* Effect.logWarning('The organizer did not split the tag in two', {tag: tag.name})
			}
			const known = Array.map(notes, note => note.id)
			const halves = Array.map(named, half => ({...half, notes: Array.intersection(half.notes, known)}))
			// An answer that leaves notes out or puts almost all in one half is no split.
			if (
				Array.some(halves, half => half.notes.length < FOLD_UNDER) ||
				Number.sumAll(Array.map(halves, half => half.notes.length)) < notes.length * 0.9
			) {
				return yield* Effect.logWarning('The organizer split the tag unevenly', {tag: tag.name})
			}
			yield* Effect.forEach(
				halves,
				Effect.fnUntraced(function* (half) {
					yield* sql`INSERT INTO tags (name, definition, createdAt) VALUES (${half.name}, ${half.definition}, ${DateTime.toEpochMillis(now)})
							ON CONFLICT (name) DO UPDATE SET writtenAt = NULL`
					if (Array.isReadonlyArrayNonEmpty(half.notes)) {
						yield* sql`UPDATE OR IGNORE note_tags SET tag = ${half.name} WHERE tag = ${tag.name} AND noteId IN ${sql.in(half.notes)}`
					}
				}),
				{concurrency: 1, discard: true}
			).pipe(
				// A note the answer left out, one in ten at most, goes with the first half.
				Effect.andThen(
					Option.match(Array.head(halves), {
						onNone: () => Effect.void,
						onSome: half => sql`UPDATE OR IGNORE note_tags SET tag = ${half.name} WHERE tag = ${tag.name}`
					})
				),
				Effect.andThen(sql`DELETE FROM note_tags WHERE tag = ${tag.name}`),
				Effect.andThen(sql`DELETE FROM tags WHERE name = ${tag.name}`),
				sql.withTransaction,
				asNotesError,
				Reactivity.mutation(['pages', 'notes'])
			)
		})

		// A tag too small for a page of its own, once it had time to grow, folds into its nearest.
		const fold = Effect.fnUntraced(function* (
			userId: UserId,
			tag: TagRow,
			others: Array.NonEmptyReadonlyArray<TagRow>,
			now: DateTime.Utc
		) {
			const notes = yield* asNotesError(tagNotes(tag.name))
			const into = yield* organizer.fold(userId, {others, tag, titles: Array.map(notes, note => note.title)})
			// Just before the earliest note it brings, so its new page takes them all.
			const before = pipe(
				notes,
				Array.reduce(now, (least, note) => DateTime.min(least, Option.getOrElse(note.readAt, Function.constant(now)))),
				DateTime.subtractDuration(Duration.millis(1))
			)
			yield* sql`INSERT OR IGNORE INTO note_tags (noteId, tag, position) SELECT noteId, ${into}, position FROM note_tags WHERE tag = ${tag.name}`.pipe(
				Effect.andThen(sql`DELETE FROM note_tags WHERE tag = ${tag.name}`),
				Effect.andThen(sql`DELETE FROM tags WHERE name = ${tag.name}`),
				// The notes it brings are lessons its new page has not taken yet.
				Effect.andThen(
					sql`UPDATE tags SET writtenAt = min(coalesce(writtenAt, ${DateTime.toEpochMillis(before)}), ${DateTime.toEpochMillis(before)}) WHERE name = ${into}`
				),
				sql.withTransaction,
				asNotesError,
				Reactivity.mutation(['pages', 'notes'])
			)
		})

		// One tag weighed against the tags as the last split or fold left them.
		const balance = Effect.fnUntraced(function* (userId: UserId, name: TagName, now: DateTime.Utc) {
			const found = yield* tags
			yield* pipe(
				Array.findFirst(found, tag => tag.name === name),
				Option.flatMap(tag => balanceOf(tag, found, now)),
				Option.match({
					onNone: () => Effect.void,
					onSome: Balance.match({
						Fold: chosen => fold(userId, chosen.tag, chosen.others, now),
						Split: chosen => split(userId, chosen.tag, found, now)
					})
				})
			)
		})

		// Tags are balanced once every saved note was read again, so a split weighs what the notes now say.
		const rebalance = Effect.fnUntraced(function* (userId: UserId) {
			if ((yield* asNotesError(unread())).count > 0) return
			const now = yield* DateTime.now
			yield* Effect.forEach(yield* tags, tag => balance(userId, tag.name, now), {concurrency: 1, discard: true})
		}, Effect.withSpan('Pages.rebalance'))

		// The tags in balance, then every page with lessons it has not taken; the AI failing leaves them for the next pass.
		const pass = Effect.gen(function* () {
			const userId = Option.getOrUndefined(yield* asNotesError(payer()))?.requester
			if (userId === undefined) return
			yield* rebalance(userId)
			for (const tag of yield* tags) {
				if (
					Option.exists(tag.newest, newest =>
						Option.match(tag.writtenAt, {onNone: Function.constTrue, onSome: DateTime.isLessThan(newest)})
					)
				) {
					yield* write(userId, tag)
				}
			}
		})

		yield* Stream.merge(Stream.tick('30 minutes'), Stream.fromQueue(signals)).pipe(
			Stream.debounce('30 seconds'),
			Stream.runForEach(() => Effect.catch(pass, error => Effect.logWarning('The pages were not rewritten', error))),
			Effect.forkScoped
		)

		const pageOf = Effect.fnUntraced(function* (tag: TagName) {
			const row = yield* asNotesError(definitionOf(tag))
			const revision = yield* asNotesError(latest(tag))
			return Page.make({
				definition: Option.flatMap(row, found => found.definition),
				revision: Option.match(revision, {onNone: Function.constant(0), onSome: found => found.revision}),
				rules: Option.match(revision, {onNone: () => [], onSome: found => found.rules}),
				tag,
				updatedAt: Option.map(revision, found => found.createdAt)
			})
		})

		return {
			feed: sql
				.reactive(
					['pages'],
					Effect.flatMap(DateTime.now, now =>
						SqlSchema.findAll({
							Request: Schema.Int,
							Result: RuleChange,
							execute: since =>
								sql`SELECT * FROM rule_changes WHERE createdAt > ${since} ORDER BY createdAt DESC, tag, position`
						})(DateTime.toEpochMillis(DateTime.subtract(now, {days: 30})))
					)
				)
				.pipe(Stream.mapError(asStorageNotesError), Stream.withSpan('Pages.feed', {attributes: {'rpc.stream': true}})),
			// The page as an agent reads it.
			markdown: Effect.fn('Pages.markdown')(function* (tag: TagName) {
				const page = yield* pageOf(tag)
				if (page.revision === 0 && Option.isNone(page.definition)) {
					return yield* NotesError.make({
						cause: Option.none(),
						message: 'No tag has this name; search_notes lists the tags notes carry.',
						reason: Option.none()
					})
				}
				const titles = yield* Array.match(Array.dedupe(Array.flatMap(page.rules, rule => rule.notes)), {
					onEmpty: () => Effect.succeed([]),
					onNonEmpty: found => asNotesError(titlesOf(found))
				})
				return pageMarkdown(
					page,
					Record.fromIterableWith(titles, row => [row.id, row.title])
				)
			}),
			page: (tag: TagName) =>
				sql
					.reactive(['pages'], pageOf(tag))
					.pipe(
						Stream.changesWith(Schema.toEquivalence(Page)),
						Stream.mapError(asStorageNotesError),
						Stream.withSpan('Pages.page', {attributes: {'rpc.stream': true}})
					),
			// Every tag with its symbol, most used first, for the phone's home.
			tagItems: sql
				.reactive(
					['notes'],
					SqlSchema.findAll({
						Request: Schema.Void,
						Result: TagItem,
						execute: () => sql`
							SELECT tags.name, tags.symbol, count(*) AS count
							FROM note_tags JOIN tags ON tags.name = note_tags.tag
							GROUP BY tags.name ORDER BY count DESC, tags.name
						`
					})()
				)
				.pipe(Stream.mapError(asStorageNotesError), Stream.withSpan('Pages.tags', {attributes: {'rpc.stream': true}})),
			// A note was read whole, so its tags' pages have lessons to take.
			touched: Effect.asVoid(Queue.offer(signals, undefined))
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
