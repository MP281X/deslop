import {
	Array,
	Context,
	Effect,
	Function,
	HashSet,
	Layer,
	Option,
	Predicate,
	Queue,
	Record,
	Ref,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {everySoOften} from '@deslop/runtime/server/rounds'
import {answered} from '@deslop/runtime/shared/spans'

import {citingLive, joined, pageMarkdown, placed} from './shared.ts'
import {widenTags} from './widen.ts'

import {Lesson, NoteId, NotesError, TagName, WrittenPage} from '#notes/contract.ts'
import type {Rule, Tag} from '#notes/contract.ts'
import {Notes} from '#notes/server.ts'
import {asNotesError} from '#notes/writes.ts'
import {Organizer} from '#tags/server.ts'

// The page of rules each tag keeps: every rule its notes taught, in its own words, under the headings the AI puts them in.
export class Pages extends Context.Service<Pages>()('@deslop/stash/rules/server/Pages', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const notes = yield* Notes
		const organizer = yield* Organizer
		const signals = yield* Queue.sliding<void>(1)
		// The notes under no tag that were last looked at.
		const loose = yield* Ref.make<readonly NoteId[]>([])

		const written = SqlSchema.findOneOption({
			Request: TagName,
			Result: Schema.Struct({rules: WrittenPage.fields.rules}),
			execute: tag => sql`SELECT rules FROM ${sql(WrittenPage.table)} WHERE tag = ${tag}`
		})
		const keep = SqlSchema.void({
			Request: WrittenPage,
			execute: page => sql`INSERT OR REPLACE INTO ${sql(WrittenPage.table)} ${sql.insert(page)}`
		})
		// Also the notes read since that are under other tags, with none, so what they taught before leaves the page.
		const lessonsSince = SqlSchema.findAll({
			Request: Schema.Struct({since: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis), tag: TagName}),
			Result: Schema.Struct({
				id: NoteId,
				lessons: Schema.fromJsonString(Schema.Array(Lesson)),
				readAt: Schema.DateTimeUtcFromMillis
			}),
			execute: request => sql`
				SELECT id, readAt, iif(id IN (SELECT noteId FROM note_tags WHERE tag = ${request.tag}), lessons, '[]') AS lessons
				FROM notes WHERE (${request.since} IS NULL OR readAt > ${request.since}) AND lessons IS NOT NULL ORDER BY readAt
			`
		})
		const markWritten = SqlSchema.void({
			Request: Schema.Struct({name: TagName, writtenAt: Schema.DateTimeUtcFromMillis}),
			execute: request => sql`UPDATE tags SET writtenAt = ${request.writtenAt} WHERE name = ${request.name}`
		})
		const titlesOf = SqlSchema.findAll({
			Request: Schema.Array(NoteId),
			Result: Schema.Struct({id: NoteId, title: Schema.String}),
			execute: ids => sql`SELECT id, title FROM notes WHERE id IN ${sql.in(ids)}`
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

		// The page with the lessons read since it was last written, kept at once so that none waits for the AI.
		const take = Effect.fnUntraced(
			function* (tag: Tag) {
				const read = yield* lessonsSince({since: tag.writtenAt, tag: tag.name})
				const before = Option.match(yield* written(tag.name), {onNone: () => [], onSome: Struct.get('rules')})
				const rules = (yield* live(joined(before, read))).rules
				if (Array.isReadonlyArrayNonEmpty(read)) {
					yield* keep(WrittenPage.make({rules, tag: tag.name}))
					yield* markWritten({name: tag.name, writtenAt: Array.lastNonEmpty(read).readAt})
				}
				return rules
			},
			sql.withTransaction,
			asNotesError
		)

		const order = Effect.fnUntraced(function* (tag: Tag, rules: readonly Rule[]) {
			yield* Effect.annotateCurrentSpan({count: rules.length, tag: tag.name})
			const headings = yield* organizer.order({rules, tag})
			yield* asNotesError(keep(WrittenPage.make({rules: placed(rules, headings), tag: tag.name})))
		}, Effect.withSpan('Pages.order'))

		const touched = Effect.asVoid(Queue.offer(signals, undefined))

		// One the AI fails waits for the next pass and holds back no other.
		const write = Effect.fnUntraced(
			function* (tag: Tag) {
				const rules = yield* take(tag)
				const due = Array.some(rules, rule => String.isEmpty(rule.heading))
				if (due) yield* order(tag, rules)
				return due
			},
			Effect.tapError(error => Effect.logWarning('A page was not put in order', error)),
			Effect.orElseSucceed(Function.constFalse)
		)

		// The tag the notes under none may have in common, then every page with lessons it has not placed, a few at once.
		const pass = Effect.zipWith(
			widenTags(loose).pipe(
				Effect.tapError(error => Effect.logWarning('The notes under no tag were not looked at', error)),
				Effect.orElseSucceed(Function.constFalse)
			),
			Effect.flatMap(notes.tags, Effect.forEach(write, {concurrency: 6})),
			(added, ordered) => added || Array.contains(ordered, true)
		)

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
			// The page as an agent reads it.
			markdown: Effect.fn('Pages.markdown')(function* (tag: TagName) {
				const tags = yield* notes.tags
				const row = Option.getOrUndefined(Array.findFirst(tags, known => known.name === tag))
				if (Predicate.isUndefined(row)) {
					const names = pipe(tags, Array.map(Struct.get('name')), Array.join(', '))
					return yield* answered(NotesError.make({message: `No tag has this name. The tags are ${names}.`}))
				}
				const page = yield* asNotesError(written(tag))
				const shown = yield* live(Option.match(page, {onNone: () => [], onSome: Struct.get('rules')}))
				return pageMarkdown({definition: row.definition, rules: shown.rules, tag}, shown.titles)
			}),
			// A note was read whole, so its tags' pages have lessons to take.
			touched
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
