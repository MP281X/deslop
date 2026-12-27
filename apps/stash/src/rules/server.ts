import {
	Array,
	Context,
	Effect,
	Function,
	Order,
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
	Tuple,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {SqlClient, SqlSchema} from 'effect/sql'

import {everySoOften} from '@deslop/runtime/server/rounds'
import {answered} from '@deslop/runtime/shared/spans'

import {pageMarkdown, placed} from './shared.ts'
import {widenTags} from './widen.ts'

import {NoteId, NotesError, TagName, PageOrder, Rule} from '#notes/contract.ts'
import type {Tag} from '#notes/contract.ts'
import {ruleKey} from '#notes/migrations.ts'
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

		const digest = yield* Digest.Digest
		const written = SqlSchema.findOneOption({
			Request: TagName,
			Result: PageOrder,
			execute: tag => sql`SELECT * FROM page_order WHERE tag = ${tag}`
		})
		const keep = SqlSchema.void({
			Request: PageOrder.insert,
			execute: page => sql`INSERT OR REPLACE INTO page_order ${sql.insert(page)}`
		})
		const lessons = SqlSchema.findAll({
			Request: TagName,
			Result: Schema.Struct({id: NoteId, rule: Schema.String, title: Schema.String}),
			execute: tag => sql`SELECT DISTINCT notes.id, notes.title, rule FROM citations JOIN notes ON notes.id = noteId
				WHERE tag = ${tag} ORDER BY notes.rowid`
		})
		// Only the order and headings can go stale. New words have no heading yet; changed or deleted citations need no cleanup.
		const live = Effect.fnUntraced(function* (tag: TagName) {
			const read = yield* asNotesError(lessons(tag))
			const places = Option.match(yield* asNotesError(written(tag)), {onNone: () => [], onSome: Struct.get('places')})
			const byKey = Record.fromEntries(
				Array.map(places, (place, index) => Tuple.make(place.key, {heading: place.heading, index}))
			)
			const rules = yield* pipe(
				Effect.forEach(
					Record.toEntries(Array.groupBy(read, Struct.get('rule'))),
					Effect.fnUntraced(function* (entry) {
						const rule = entry[0]
						const key = yield* ruleKey(digest, rule)
						const place = byKey[key]
						return {
							index: place?.index ?? places.length,
							rule: Rule.make({heading: place?.heading ?? '', key, notes: Array.map(entry[1], Struct.get('id')), rule})
						}
					}),
					{concurrency: 1}
				),
				Effect.map(Array.sortWith(Struct.get('index'), Order.Number)),
				Effect.map(Array.map(Struct.get('rule')))
			)
			return {rules, titles: Record.fromIterableWith(read, row => [row.id, row.title])}
		})

		const order = Effect.fnUntraced(function* (tag: Tag, rules: readonly Rule[]) {
			yield* Effect.annotateCurrentSpan({count: rules.length, tag: tag.name})
			const headings = yield* organizer.order({rules, tag})
			yield* asNotesError(keep({places: placed(rules, headings), tag: tag.name}))
		}, Effect.withSpan('Pages.order'))

		const touched = Effect.asVoid(Queue.offer(signals, undefined))

		// One the AI fails waits for the next pass and holds back no other.
		const write = Effect.fnUntraced(
			function* (tag: Tag) {
				const rules = (yield* live(tag.name)).rules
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
				const shown = yield* live(tag)
				return pageMarkdown({definition: row.definition, rules: shown.rules, tag}, shown.titles)
			}),
			// A note was read whole, so its tags' pages have lessons to take.
			touched
		}
	})
}) {
	static readonly layer = Layer.provide(Layer.effect(this, this.make), Digest.layerWebCrypto)
}
