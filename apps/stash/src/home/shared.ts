import {Array, HashSet, Number, Function, Option, Order, String, pipe} from 'effect'

import {sections} from '@deslop/components/sections'
import type {Section} from '@deslop/components/sections'

import type {NoteItem} from '#notes/contract.ts'
import {FROM, Query, fromSource, searchable} from '#notes/shared.ts'

// What a search says while it runs, as the web and the iPhone say it.
export const SEARCHING = 'Searching notes…'

// The unicode61 index ignores Latin diacritics. Match the same token
// prefixes in cached summaries without rewriting the spelling on screen.
function fold(value: string) {
	return pipe(
		value,
		String.toLowerCase,
		String.normalize('NFD'),
		String.replaceAll(/(?<=\p{Script=Latin})\p{M}+/gu, '')
	)
}

function wordsOf(value: string) {
	return pipe(value, fold, searchable, String.split(/[^\p{L}\p{M}\p{N}]+/u), Array.filter(String.isNonEmpty))
}

export function matchText(query: string) {
	const words = pipe(
		String.trim(query),
		String.split(/\s+/u),
		Array.filter(word => !String.startsWith(String.toLowerCase(word), FROM)),
		Array.map(String.replace(/^#/u, '')),
		Array.filter(word => !Query.isBlank(Query.parse(word))),
		Array.map(fold),
		Array.sortWith(word => word.length, Order.flip(Order.Number))
	)
	if (Array.isReadonlyArrayEmpty(words)) return (value: string) => [{match: false, text: value}]
	return (value: string) =>
		pipe(
			String.split(value, /(?<word>\p{scx=Han}|\p{scx=Hiragana}|\p{scx=Katakana}|[\p{L}\p{N}\p{M}]+(?:\+\+|#)?)/u),
			Array.filter(String.isNonEmpty),
			Array.flatMap(text => {
				const normalized = fold(text)
				const match = pipe(
					words,
					Array.findFirst(word => String.startsWith(normalized, word)),
					Option.getOrElse(Function.constant(''))
				)
				if (String.isEmpty(match)) return [{match: false, text}]
				const end =
					text.length === normalized.length
						? match.length
						: pipe(
								String.split(text, /(?=\P{M})/u),
								Array.takeWhile((_, i) => i < Array.fromIterable(match).length),
								Array.join(''),
								String.length
							)
				const rest = String.slice(text, end)
				return [
					{match: true, text: String.slice(text, 0, end)},
					...(String.isEmpty(rest) ? [] : [{match: false, text: rest}])
				]
			})
		)
}

// Offline the saved listing is available even for notes whose full articles were never opened.
export function savedMatches(notes: readonly NoteItem[], query: string) {
	const words = Query.parse(query)
	if (Query.isBlank(words)) return []
	const phrases = Array.map(words.terms, wordsOf)
	return Array.filter(notes, note => {
		const tags = HashSet.fromIterable<string>(note.tags)
		if (!Array.every(words.tags, tag => HashSet.has(tags, tag))) return false
		if (!Array.every(words.sources, word => Option.exists(note.url, url => fromSource(word, url)))) return false
		const tokens = wordsOf(
			Array.join([note.title, note.summary, Option.getOrElse(note.author, Function.constant('')), ...note.tags], ' ')
		)
		for (const phrase of phrases) {
			if (
				!Array.some(tokens, (_, start) =>
					Array.every(phrase, (word, offset) => {
						const token = tokens[start + offset] ?? ''
						return offset === Number.decrement(phrase.length) ? String.startsWith(token, word) : token === word
					})
				)
			) {
				return false
			}
		}
		return true
	})
}

// What the iPhone's search field says while empty: it finds notes by any word, `#tag` or `from:site`.
export const SEARCH_PROMPT = 'Search notes'

// What the bar's search finds, as the web's field names it.
export const SEARCH_LABEL = 'Search notes, #tag or from:site'

// Stash has one section, its notes: the web's sidebar, the iPhone's section menu and the G jump read it.
export const SECTIONS = sections([
	{id: 'notes', key: 'n', label: 'Notes', symbol: 'doc.text'}
] as const satisfies readonly Section<'notes'>[])
