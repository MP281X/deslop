import {
	Array,
	Context,
	DateTime,
	Effect,
	Function,
	HashSet,
	Layer,
	MutableRef,
	Option,
	Predicate,
	Queue,
	Record,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {everySoOften} from '@deslop/runtime/server/rounds'
import {UserId} from '@deslop/runtime/shared/auth'

import {TagRow} from './balance.ts'
import {balanceTags} from './rebalance.ts'
import {citingLive, pageMarkdown} from './shared.ts'

import {Lesson, NamedTag, NoteId, NotesError, Rule, TagName, WrittenPage} from '#notes/contract.ts'
import {asNotesError} from '#notes/writes.ts'
import {Organizer} from '#tags/server.ts'

const sameRules = Schema.toEquivalence(Schema.Array(Rule))

// The pages of rules each tag keeps, rewritten from the lessons of the notes read since they were last written.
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
		const written = SqlSchema.findOneOption({
			Request: TagName,
			Result: Schema.Struct({rules: WrittenPage.fields.rules}),
			execute: tag => sql`SELECT rules FROM ${sql(WrittenPage.table)} WHERE tag = ${tag}`
		})
		const keep = SqlSchema.void({
			Request: WrittenPage,
			execute: page => sql`INSERT OR REPLACE INTO ${sql(WrittenPage.table)} ${sql.insert(page)}`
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
				const current = Option.getOrUndefined(yield* written(tag.name))
				return Option.some({before: (yield* live(current?.rules ?? [])).rules, current, lessons})
			},
			sql.withTransaction,
			asNotesError
		)

		// One page rewritten from the lessons read since it was last written; false when it must wait.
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
			yield* pipe(
				Effect.gen(function* () {
					// Moved headings and citations alone are written too, so the lessons this write consumes are never lost.
					if (Predicate.isUndefined(material.current) || !sameRules(material.current.rules, rules)) {
						yield* keep(WrittenPage.make({rules, tag: tag.name}))
					}
					yield* markWritten({name: tag.name, writtenAt: newest})
				}),
				sql.withTransaction,
				asNotesError
			)
			return true
		}, Effect.withSpan('Pages.write'))

		const touched = Effect.asVoid(Queue.offer(signals, undefined))

		// The tags in balance, then every page with lessons it has not taken; the AI failing leaves them for the next pass. It looks again after a deletion that can still be undone.
		const pass = Effect.gen(function* () {
			if ((yield* asNotesError(undoable(yield* DateTime.now))).count > 0) return yield* Effect.as(touched, false)
			const userId = Option.getOrUndefined(yield* asNotesError(payer()))?.requester
			if (Predicate.isUndefined(userId)) return false
			const changed = MutableRef.make(false)
			for (const tag of yield* balanceTags(userId)) {
				if (
					Option.exists(tag.newest, newest =>
						Option.match(tag.writtenAt, {onNone: Function.constTrue, onSome: DateTime.isLessThan(newest)})
					)
				) {
					if (!(yield* write(userId, tag))) return yield* Effect.as(touched, MutableRef.get(changed))
					MutableRef.set(changed, true)
				}
			}
			return MutableRef.get(changed)
		})

		yield* everySoOften(
			'Pages.pass',
			{
				every: '30 minutes',
				failed: 'The pages were not rewritten',
				when: Stream.debounce(Stream.fromQueue(signals), '30 seconds')
			},
			pass
		)

		return {
			// The page as an agent reads it. A tag no note carries has none.
			markdown: Effect.fn('Pages.markdown')(function* (tag: TagName) {
				const row = yield* asNotesError(definitionOf(tag))
				const definition = Option.flatMap(row, Struct.get('definition'))
				const page = yield* Option.isNone(row) ? Effect.succeedNone : asNotesError(written(tag))
				if (Option.isNone(page) && Option.isNone(definition)) {
					return yield* NotesError.make({
						message: 'No tag has this name; search_notes lists the tags notes carry.',
						reason: Option.none()
					})
				}
				const shown = yield* live(Option.match(page, {onNone: () => [], onSome: Struct.get('rules')}))
				return pageMarkdown({definition, rules: shown.rules, tag}, shown.titles)
			}),
			// A note was read whole, so its tags' pages have lessons to take.
			touched
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
