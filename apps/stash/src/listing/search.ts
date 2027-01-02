import {Array, Effect, Function, Number, Option, Schema, String, Struct, pipe} from 'effect'

import {SqlSchema} from 'effect/sql'
import type {SqlClient} from 'effect/sql'

// A question's scaffolding still finds notes, but isn't evidence against the subject.
const FILLER =
	/^(?:a|an|and|are|about|at|best|can|did|do|does|for|from|how|i|in|is|it|my|of|on|or|post|that|the|this|to|was|way|what|where|with|you|che|come|con|da|di|del|della|e|gli|il|la|le|lo|per|su|un|una)$/u

// One shared deletion also admits unrelated pairs (trail / trial, but also bread / ready).
// Check the first difference; only insertion, omission, substitution or a neighboring swap counts.
export function oneEdit(a: string, b: string) {
	const i = pipe(
		Array.fromIterable(a),
		Array.findFirstIndex((letter, at) => letter !== b[at]),
		Option.getOrElse(Function.constant(a.length))
	)
	const left = String.slice(a, i)
	const right = String.slice(b, i)
	if (a.length > b.length) return String.slice(left, 1) === right
	if (b.length > a.length) return String.slice(right, 1) === left
	return (
		String.slice(left, 1) === String.slice(right, 1) ||
		(left[0] === right[1] && left[1] === right[0] && String.slice(left, 2) === String.slice(right, 2))
	)
}

function quoted(word: string) {
	return `"${String.replaceAll(word, '"', '""')}"`
}

function near(terms: readonly string[]) {
	return `NEAR(${Array.join(terms, ' ')}, 12)`
}

// Each field votes once per word. Neither post length nor changing corpus frequencies reorder existing hits.
export function ranking(sql: SqlClient.SqlClient) {
	function field(words: string, points: number) {
		return sql`SELECT rowid AS hit, ${points} AS points FROM note_search WHERE note_search MATCH ${words}`
	}
	function post(words: string, points: number) {
		return sql`SELECT rowid AS hit, ${points} AS points FROM note_posts WHERE note_posts MATCH ${words}`
	}
	const variants = SqlSchema.findAll({
		Request: Schema.fromJsonString(Schema.Array(Schema.String)),
		Result: Schema.Struct({word: Schema.String}),
		execute: input =>
			sql`SELECT DISTINCT word FROM note_guesses WHERE fragment IN (SELECT value FROM json_each(${input}))`
	})
	const union = sql.join(' UNION ALL ', false)
	return Effect.fnUntraced(function* (input: readonly string[]) {
		const clues = Array.filter(input, term => Option.isNone(String.match(term, FILLER)))
		const terms = Array.isReadonlyArrayEmpty(clues) ? input : clues
		const exact = Array.map(terms, quoted)
		const fallback = terms.length === input.length ? [] : [post(pipe(input, Array.map(quoted), Array.join(' OR ')), 0)]
		// Still count coverage for pasted paragraphs, without an unbounded compound SELECT.
		if (terms.length > 8) {
			const phrases = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)))(exact)
			return union([
				...fallback,
				sql`SELECT note_posts.rowid AS hit, 1 AS points FROM json_each(${phrases}) CROSS JOIN note_posts WHERE note_posts MATCH value`
			])
		}
		const last = Option.getOrElse(Array.last(input), Function.constant(''))
		const words = Array.map(terms, (term, index) =>
			term === last && index === Number.decrement(terms.length) && Option.isSome(String.match(term, /^\p{L}{3,}$/u))
				? `${quoted(term)}*`
				: quoted(term)
		)
		const others = yield* Effect.forEach(
			terms,
			Effect.fnUntraced(function* (term) {
				if (Option.isNone(String.match(term, /^[a-zа-яё]{4,24}$/u))) return Array.empty<string>()
				return pipe(
					yield* variants([
						term,
						...Array.makeBy(term.length, i => String.slice(term, 0, i) + String.slice(term, Number.increment(i)))
					]),
					Array.filter(
						row =>
							row.word !== term &&
							(oneEdit(term, row.word) ||
								(String.endsWith(row.word, 's') && oneEdit(term, String.slice(row.word, 0, -1))))
					),
					Array.map(Struct.get('word'))
				)
			}),
			{concurrency: 1}
		)
		// Use the original spelling, not a stem, for expansions. A newly saved spelling
		// can only add hits in the note that introduced it.
		const any = Array.zipWith(
			words,
			others,
			(word, more) => `(${Array.join([word, ...Array.map(more, quoted)], ' OR ')})`
		)
		const parts = Array.flatten(
			Array.zipWith(exact, any, (spelled, word) => [
				post(spelled, 1),
				field(spelled, 2),
				field(word, 2),
				field(`{title byline}: ${word}`, 4),
				field(`{summary rules tags}: ${word}`, 2)
			])
		)
		const alternate = Array.flatten(others)
		const raw = Array.isReadonlyArrayEmpty(alternate)
			? []
			: [sql`SELECT DISTINCT hit, 1 AS points FROM note_words WHERE word IN ${sql.in(alternate)}`]
		const prefix = Option.isSome(String.match(last, /^[a-zа-яё]{3,24}$/u))
			? [sql`SELECT DISTINCT hit, 1 AS points FROM note_words WHERE word > ${last} AND word < ${`${last}\uFFFF`}`]
			: []
		const hits = [...fallback, ...parts, ...raw, ...prefix]
		if (!Number.between(terms.length, {maximum: 5, minimum: 2})) return union(hits)
		// Check one correction at a time rather than every combination of spellings.
		const corrected = Array.flatMap(others, (more, i) =>
			pipe(
				more,
				Array.map(word => Array.replace(words, i, quoted(word))),
				Array.getSomes,
				Array.map(near)
			)
		)
		const nearAny = Array.join([near(words), ...corrected], ' OR ')
		// One unrelated word shouldn't hide a tight cluster of all the others.
		const partial =
			words.length > 2
				? [
						field(
							pipe(
								words,
								Array.map((_, i) => near(Array.remove(words, i))),
								Array.join(' OR ')
							),
							7
						)
					]
				: []
		return union([
			...hits,
			post(near(exact), 18),
			field(nearAny, 12),
			field(Array.join(any, ' AND '), 4),
			field(`{title summary rules byline}: (${Array.join(any, ' AND ')})`, 4),
			field(Array.join(words, ' + '), 4),
			...partial
		])
	})
}
