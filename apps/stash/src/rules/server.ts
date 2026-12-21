import {
	Number,
	Array,
	Context,
	DateTime,
	Effect,
	Function,
	HashSet,
	Layer,
	Option,
	Predicate,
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

import {TagRow} from './balance.ts'
import {balanceTags} from './rebalance.ts'
import {citingLive, pageMarkdown} from './shared.ts'

import {Lesson, NamedTag, NoteId, NotesError, Page, PageRevision, Rule, TagName} from '#notes/contract.ts'
import {asNotesError} from '#notes/writes.ts'
import {Organizer} from '#tags/server.ts'

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly pages: never
	}
}

class Revision extends Schema.Class<Revision, {readonly brand: unique symbol}>('stash/Revision')({
	createdAt: Schema.DateTimeUtcFromMillis,
	revision: Schema.Int,
	rules: Schema.fromJsonString(Schema.Array(Rule))
}) {}
const sameRules = Schema.toEquivalence(Schema.Array(Rule))

// The pages of rules each tag keeps, rewritten from the lessons of the notes read since their last revision; every revision stays, and the feed is what each one changed.
export class Pages extends Context.Service<Pages>()('@deslop/stash/rules/server/Pages', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const organizer = yield* Organizer
		const signals = yield* Queue.sliding<void>(1)

		// A tag's definition, while a note carries the tag.
		const definitionOf = SqlSchema.findOneOption({
			Request: TagName,
			Result: Schema.Struct({definition: NamedTag.fields.definition}),
			execute: tag => sql`
				SELECT definition FROM tags
				WHERE name = ${tag} AND EXISTS (
					SELECT 1 FROM note_tags JOIN saved_notes ON saved_notes.id = note_tags.noteId WHERE note_tags.tag = tags.name
				)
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
				SELECT notes.id, notes.lessons, notes.readAt, notes.title FROM saved_notes AS notes JOIN note_tags ON note_tags.noteId = notes.id
				WHERE note_tags.tag = ${request.tag} AND (${request.since} IS NULL OR notes.readAt > ${request.since}) AND notes.lessons IS NOT NULL
				ORDER BY notes.readAt
			`
		})
		const payer = SqlSchema.findOneOption({
			Request: Schema.Void,
			Result: Schema.Struct({requester: UserId}),
			execute: () => sql`SELECT requester FROM saved_notes ORDER BY createdAt DESC LIMIT 1`
		})
		const markWritten = SqlSchema.void({
			Request: Schema.Struct({name: TagName, writtenAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis)}),
			execute: request => sql`UPDATE tags SET writtenAt = ${request.writtenAt} WHERE name = ${request.name}`
		})
		const titlesOf = SqlSchema.findAll({
			Request: Schema.Array(NoteId),
			Result: Schema.Struct({id: NoteId, title: Schema.String}),
			execute: ids => sql`SELECT id, title FROM saved_notes WHERE id IN ${sql.in(ids)}`
		})
		// The rules as they stand now: a deleted note is no longer cited, and a rule it alone supported is gone.
		const live = Effect.fnUntraced(function* (rules: readonly Rule[]) {
			const found = yield* Array.match(Array.dedupe(Array.flatMap(rules, Struct.get('notes'))), {
				onEmpty: () => Effect.succeed([]),
				onNonEmpty: ids => asNotesError(titlesOf(ids))
			})
			return {
				rules: citingLive(rules, HashSet.fromIterable(Array.map(found, Struct.get('id')))),
				titles: Record.fromIterableWith(found, row => [row.id, row.title])
			}
		})

		// Notes whose deletion can still be undone. One the sweep could not finish is past its time and no longer counts.
		const undoable = SqlSchema.findOne({
			Request: Schema.DateTimeUtcFromMillis,
			Result: Schema.Struct({count: Schema.Int}),
			execute: now => sql`SELECT count(*) AS count FROM notes WHERE deleteAt > ${now}`
		})
		// What a page is written from, read as one: a note deleted later changes nothing, and one that Undo can still bring back leaves the page for later, since a page written without it would drop what it taught.
		const materialOf = Effect.fnUntraced(
			function* (tag: TagRow) {
				if ((yield* undoable(yield* DateTime.now)).count > 0) return Option.none()
				const lessons = yield* lessonsSince({since: tag.writtenAt, tag: tag.name})
				const current = Option.getOrUndefined(yield* latest(tag.name))
				return Option.some({before: (yield* live(current?.rules ?? [])).rules, current, lessons})
			},
			sql.withTransaction,
			asNotesError
		)

		// One page rewritten from the lessons read since its last revision; false when it must wait.
		const write = Effect.fnUntraced(function* (userId: UserId, tag: TagRow) {
			const material = Option.getOrUndefined(yield* materialOf(tag))
			if (Predicate.isUndefined(material)) return false
			const newest = Array.reduce(material.lessons, tag.writtenAt, (most, note) =>
				Option.some(Option.match(most, {onNone: () => note.readAt, onSome: DateTime.max(note.readAt)}))
			)
			const rules = yield* Array.match(material.lessons, {
				onEmpty: () => Effect.succeed(material.before),
				onNonEmpty: found =>
					organizer.page(userId, {
						lessons: Array.map(found, note => Struct.pick(note, ['id', 'lessons', 'title'])),
						rules: material.before,
						tag: TagRow.entry(tag)
					})
			})
			const createdAt = yield* DateTime.now
			const revision = Number.increment(material.current?.revision ?? 0)
			const encoded = yield* Effect.mapError(
				Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Rule)))(rules),
				cause =>
					NotesError.make({cause: Option.some(cause), message: 'The page could not be stored.', reason: Option.none()})
			)
			yield* pipe(
				Effect.gen(function* () {
					// Moved headings and citations alone are a revision too, so the lessons this write consumes are never lost.
					if (Predicate.isUndefined(material.current) || !sameRules(material.current.rules, rules)) {
						yield* sql`INSERT INTO ${sql(PageRevision.table)} (tag, revision, createdAt, rules) VALUES (${tag.name}, ${revision}, ${DateTime.toEpochMillis(createdAt)}, ${encoded})`
					}
					yield* markWritten({name: tag.name, writtenAt: newest})
				}),
				sql.withTransaction,
				asNotesError,
				Reactivity.mutation(['pages'])
			)
			return true
		}, Effect.withSpan('Pages.write'))

		const touched = Effect.asVoid(Queue.offer(signals, undefined))

		// The tags in balance, then every page with lessons it has not taken; the AI failing leaves them for the next pass. It looks again after a deletion that can still be undone.
		const pass = Effect.gen(function* () {
			if ((yield* asNotesError(undoable(yield* DateTime.now))).count > 0) return yield* touched
			const userId = Option.getOrUndefined(yield* asNotesError(payer()))?.requester
			if (Predicate.isUndefined(userId)) return
			for (const tag of yield* balanceTags(userId)) {
				if (
					Option.exists(tag.newest, newest =>
						Option.match(tag.writtenAt, {onNone: Function.constTrue, onSome: DateTime.isLessThan(newest)})
					)
				) {
					if (!(yield* write(userId, tag))) return yield* touched
				}
			}
		})

		yield* Stream.merge(Stream.tick('30 minutes'), Stream.fromQueue(signals)).pipe(
			Stream.debounce('30 seconds'),
			Stream.runForEach(() => Effect.catch(pass, error => Effect.logWarning('The pages were not rewritten', error))),
			Effect.forkScoped
		)

		// A tag no note carries has no page, whatever revisions it kept.
		const pageOf = Effect.fnUntraced(function* (tag: TagName) {
			const row = yield* asNotesError(definitionOf(tag))
			const revision = yield* Option.isNone(row) ? Effect.succeedNone : asNotesError(latest(tag))
			const shown = yield* live(Option.match(revision, {onNone: () => [], onSome: found => found.rules}))
			return {
				page: Page.make({
					definition: Option.flatMap(row, Struct.get('definition')),
					revision: Option.match(revision, {onNone: Function.constant(0), onSome: found => found.revision}),
					rules: shown.rules,
					tag,
					updatedAt: Option.map(revision, Struct.get('createdAt'))
				}),
				titles: shown.titles
			}
		})

		return {
			// The page as an agent reads it.
			markdown: Effect.fn('Pages.markdown')(function* (tag: TagName) {
				const shown = yield* pageOf(tag)
				if (shown.page.revision === 0 && Option.isNone(shown.page.definition)) {
					return yield* NotesError.make({
						message: 'No tag has this name; search_notes lists the tags notes carry.',
						reason: Option.none()
					})
				}
				return pageMarkdown(shown.page, shown.titles)
			}),
			// A note was read whole, so its tags' pages have lessons to take.
			touched
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
