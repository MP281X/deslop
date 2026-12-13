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
import {citingLive, pageMarkdown, ruleChanges} from './shared.ts'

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

		// One page rewritten from the lessons read since its last revision, kept with what it changed.
		const write = Effect.fnUntraced(function* (userId: UserId, tag: TagRow) {
			const lessons = yield* asNotesError(lessonsSince({since: tag.writtenAt, tag: tag.name}))
			const newest = Array.reduce(lessons, tag.writtenAt, (most, note) =>
				Option.some(Option.match(most, {onNone: () => note.readAt, onSome: DateTime.max(note.readAt)}))
			)
			const current = Option.getOrUndefined(yield* asNotesError(latest(tag.name)))
			const stored = current?.rules ?? []
			const before = (yield* live(stored)).rules
			const rules = yield* Array.match(lessons, {
				onEmpty: () => Effect.succeed(before),
				onNonEmpty: found =>
					organizer.page(userId, {
						lessons: Array.map(found, note => Struct.pick(note, ['id', 'lessons', 'title'])),
						rules: before,
						tag: TagRow.entry(tag)
					})
			})
			const changes = ruleChanges(stored, rules)
			const createdAt = yield* DateTime.now
			const revision = Number.increment(current?.revision ?? 0)
			const encoded = yield* Effect.mapError(
				Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Rule)))(rules),
				cause =>
					NotesError.make({cause: Option.some(cause), message: 'The page could not be stored.', reason: Option.none()})
			)
			const rows = Array.map(changes, (change, position) => ({...change, createdAt, position, revision, tag: tag.name}))
			yield* pipe(
				Effect.gen(function* () {
					// Moved headings and citations alone are a revision too, so the lessons this write consumes are never lost.
					if (Predicate.isUndefined(current) || !sameRules(stored, rules)) {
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

		// The tags in balance, then every page with lessons it has not taken; the AI failing leaves them for the next pass.
		const pass = Effect.gen(function* () {
			const userId = Option.getOrUndefined(yield* asNotesError(payer()))?.requester
			if (Predicate.isUndefined(userId)) return
			for (const tag of yield* balanceTags(userId)) {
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
			feed: sql
				.reactive(
					['pages', 'notes'],
					Effect.flatMap(DateTime.now, now =>
						now.pipe(
							DateTime.subtract({days: 30}),
							DateTime.toEpochMillis,
							SqlSchema.findAll({
								Request: Schema.Int,
								Result: RuleChange,
								execute: since => sql`SELECT * FROM rule_changes
								WHERE createdAt > ${since} AND EXISTS (SELECT 1 FROM note_tags WHERE note_tags.tag = rule_changes.tag)
								ORDER BY createdAt DESC, tag, position`
							})
						)
					)
				)
				.pipe(Stream.mapError(asStorageNotesError), Stream.withSpan('Pages.feed', {attributes: {'rpc.stream': true}})),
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
			page: (tag: TagName) =>
				sql
					.reactive(['pages', 'notes'], Effect.map(pageOf(tag), Struct.get('page')))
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
