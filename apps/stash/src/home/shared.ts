import {Array, HashSet, Number, Function, Option, Order, Schema, String, pipe} from 'effect'

import {noneOf} from '@deslop/components/format'
import {sections} from '@deslop/components/sections'
import type {Section} from '@deslop/components/sections'

import type {NoteItem} from '#notes/contract.ts'
import {Query, searchable} from '#notes/shared.ts'

// What a search says while it runs and when it finds nothing, and why the tag list is empty, as the web says them.
export const SEARCHING = 'Searching saves…'
export const NO_TAGS = {cause: 'Tags appear once Stash reads a save.', title: noneOf('tags')}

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

// What the search field says while empty, on the web and the iPhone.
export const SEARCH_PROMPT = 'Search or #tag'

// What the tags page's search field says while empty: it finds tags by name.
export const TAG_SEARCH_PROMPT = 'Search tags'

// Which list the home shows: the saves, or the tags they were filed under.
export type HomeView = typeof HomeView.Type
export const HomeView = Schema.Literals(['saves', 'tags'])

// The home's two pages by their names.
export const PAGES = {saves: 'Notes', tags: 'Tags'} as const

// Stash's sections, declared once: the web's sidebar, the iPhone's section menu and the G jumps read them.
export const SECTIONS = sections([
	{id: 'saves', key: 'n', label: PAGES.saves, symbol: 'doc.text'},
	{id: 'tags', key: 't', label: PAGES.tags, symbol: 'tag'}
] as const satisfies readonly Section<HomeView>[])
