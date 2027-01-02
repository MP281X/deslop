import {Array, Effect, Function, Number, Option, Schema, String, Struct, pipe} from 'effect'

import {SqlSchema} from 'effect/sql'
import type {SqlClient} from 'effect/sql'

import {NoteGuess} from '#notes/contract.ts'

// A question's scaffolding still finds notes, but isn't evidence against the subject.
const FILLER =
	/^(?:a|an|and|are|about|at|best|can|did|do|does|for|from|how|i|in|is|it|my|of|on|or|post|that|the|this|to|was|way|what|where|with|you|why|when|who|which|would|should|use|show|me|one|using|please|find|saved|che|quando|perché|usare|quale|dove|come|con|da|di|del|della|e|gli|il|la|le|lo|per|su|un|una)$/u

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

function fragments(form: string) {
	return [form, ...Array.makeBy(form.length, i => String.slice(form, 0, i) + String.slice(form, Number.increment(i)))]
}

function quoted(word: string) {
	return `"${String.replaceAll(word, '"', '""')}"`
}

function near(terms: readonly string[]) {
	return `NEAR(${Array.join(terms, ' ')}, 12)`
}

// Only the matching note contributes to its score, so another save can't reorder existing hits.
export function ranking(sql: SqlClient.SqlClient) {
	function field(words: string, points: number) {
		return sql`SELECT rowid AS hit, ${points} AS points, 0 AS clue FROM note_search WHERE note_search MATCH ${words}`
	}
	function post(words: string, points: number) {
		return sql`SELECT rowid AS hit, ${points} AS points, 0 AS clue FROM note_posts WHERE note_posts MATCH ${words}`
	}
	const variants = SqlSchema.findAll({
		Request: Schema.fromJsonString(Schema.Array(Schema.String)),
		Result: NoteGuess.select.mapFields(Struct.pick(['word'])),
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
		if (terms.length > 48) {
			const phrases = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)))(exact)
			return union([
				...fallback,
				sql`SELECT note_posts.rowid AS hit, 1 AS points, 0 AS clue FROM json_each(${phrases}) CROSS JOIN note_posts WHERE note_posts MATCH value
					UNION ALL SELECT note_search.rowid AS hit, 2 AS points, 0 AS clue FROM json_each(${phrases}) CROSS JOIN note_search WHERE note_search MATCH value`
			])
		}
		const last = Option.getOrElse(Array.last(input), Function.constant(''))
		const completing = Option.contains(Array.last(terms), last)
		const words = Array.map(terms, (term, index) =>
			term === last && index === Number.decrement(terms.length) && Option.isSome(String.match(term, /^\p{L}{3,}$/u))
				? `${quoted(term)}*`
				: quoted(term)
		)
		const others = yield* Effect.forEach(
			terms,
			Effect.fnUntraced(function* (term) {
				if (Option.isNone(String.match(term, /^[a-zа-яё]{4,24}$/u))) return Array.empty<string>()
				const singular = String.endsWith(term, 's') ? String.slice(term, 0, -1) : term
				return pipe(
					yield* variants(singular === term ? fragments(term) : [...fragments(term), ...fragments(singular)]),
					Array.filter(
						row =>
							row.word !== term &&
							(oneEdit(term, row.word) ||
								(singular !== term && oneEdit(singular, row.word)) ||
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
		// Prefer a real word even to a tempting correction in the title. Give the
		// same field credit to both numbers of an ordinary plural.
		const parts = Array.flatMap(terms, (term, i) => {
			const spelled = quoted(term)
			const word = any[i] ?? spelled
			const other = String.endsWith(term, 's') ? String.slice(term, 0, -1) : `${term}s`
			const forms = Option.isSome(String.match(term, /^[a-z]{3,24}$/u)) ? `(${spelled} OR ${quoted(other)})` : spelled
			return [
				sql`SELECT rowid AS hit, 4 AS points, 1 AS clue FROM note_posts WHERE note_posts MATCH ${spelled}`,
				field(forms, 4),
				field(word, 1),
				field(`{title byline}: ${forms}`, 4),
				field(`{summary rules tags}: ${forms}`, 2)
			]
		})
		const alternate = Array.flatten(others)
		const raw = Array.isReadonlyArrayEmpty(alternate)
			? []
			: [sql`SELECT DISTINCT hit, 1 AS points, 0 AS clue FROM note_words WHERE word IN ${sql.in(alternate)}`]
		const prefix =
			completing && Option.isSome(String.match(last, /^[a-zа-яё]{3,24}$/u))
				? [
						sql`SELECT DISTINCT hit, 1 AS points, 0 AS clue FROM note_words WHERE word > ${last} AND word < ${`${last}\uFFFF`}`
					]
				: []
		// Remembered fragments survive a wrong or missing word elsewhere in a question.
		const phrases = Array.zipWith(exact, Array.drop(exact, 1), (a, b) => field(`${a} + ${b}`, 8))
		const hits = [...fallback, ...parts, ...raw, ...prefix, ...phrases]
		if (!Number.between(terms.length, {maximum: 5, minimum: 2})) return union(hits)
		// Reward a complete passage per word, even if it is buried in a long
		// transcript. A partial cluster earns just the pairs that survived.
		const pairs =
			exact.length === 2
				? []
				: Array.flatMap(exact, (a, i) =>
						pipe(
							exact,
							Array.drop(Number.increment(i)),
							Array.map(b => post(near([a, b]), 4))
						)
					)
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
			...pairs,
			post(near(exact), Number.multiply(12, exact.length)),
			// A phrase anywhere in the original post is a focused passage of its own.
			post(Array.join(exact, ' + '), Number.multiply(16, exact.length)),
			field(nearAny, 10),
			field(Array.join(any, ' AND '), 4),
			field(Array.join(exact, ' AND '), 5),
			field(`{title byline}: (${Array.join(words, ' AND ')})`, 12),
			field(`{title summary rules byline}: (${Array.join(words, ' AND ')})`, 5),
			field(Array.join(words, ' + '), 4),
			...partial
		])
	})
}
