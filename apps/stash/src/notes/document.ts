import {Array, Function, Number, Option, String, Tuple, pipe} from 'effect'

import {commentOf} from './content.ts'
import type {Note} from './contract.ts'

const URL_ONLY = /^https?:\/\/\S+$/u
const AUTHOR_URL = /^[^\n]+ · https?:\/\/\S+$/u
const MEDIA_DETAILS = /^[^\n]+,\s*\d{4}-\d{2}-\d{2},\s*\d{2}:\d{2}$/u
const HEADING = /^(?<hashes>#{1,6})\s+(?<title>[^\n]*)$/u
const IMAGE_ONLY = /^!\[[^\]]*\]\([^)]*\)$/u

// A note's whole text; one not read whole yet answers with the texts Stash had saved. The owner's own lines the text does not hold yet, such as words a repeat share brought after its read, follow it once each, without their links.
export function documentOf(note: Note) {
	const shown = Option.getOrElse(note.document, () =>
		pipe(
			[
				`# ${note.title}`,
				Option.getOrElse(note.body, Function.constant('')),
				note.content,
				Option.match(note.transcript, {onNone: Function.constant(''), onSome: text => `## Transcript\n\n${text}`}),
				String.isEmpty(note.content) ? note.text : ''
			],
			Array.filter(String.isNonEmpty),
			Array.join('\n\n')
		)
	)
	const held = commentOf(shown)
	return pipe(
		note.text,
		String.split('\n'),
		Array.map(commentOf),
		Array.filter(words => String.isNonEmpty(words) && !String.includes(held, words)),
		Array.dedupe,
		Array.map(words => `> ${words}`),
		Array.prepend(shown),
		Array.join('\n\n')
	)
}

function metadataBlock(text: string) {
	const lines = pipe(String.split(text, '\n'), Array.map(String.trim), Array.filter(String.isNonEmpty))
	if (Array.isReadonlyArrayEmpty(lines) || lines.length > 3) return false
	if (lines.length === 1 && Option.isSome(String.match(lines[0] ?? '', AUTHOR_URL))) return true
	return (
		Array.some(lines, line => Option.isSome(String.match(line, URL_ONLY))) &&
		Array.every(lines, line =>
			Array.some([URL_ONLY, AUTHOR_URL, MEDIA_DETAILS], pattern => Option.isSome(String.match(line, pattern)))
		)
	)
}

// What the reader shows of a note: its own words as Markdown, without the title above, source metadata, the transcript the agent reads, a description already under the title, or a Description heading that only opens its words or heads nothing.
export function articleOf(note: Note) {
	const items = pipe(
		String.split(documentOf(note), /\n{2,}/u),
		Array.map(String.trim),
		Array.filter(String.isNonEmpty),
		Array.map(block =>
			pipe(
				block,
				String.match(HEADING),
				Option.match({
					onNone: () => ({heading: 0, text: block}),
					onSome: found => ({
						heading: found.groups?.['hashes']?.length ?? 1,
						text: String.trim(found.groups?.['title'] ?? '')
					})
				})
			)
		),
		Array.mapAccum({skip: 0}, (state, item) => {
			if (item.heading > 0) {
				const skip = state.skip > 0 && item.heading <= state.skip ? 0 : state.skip
				if (String.toLowerCase(item.text) === 'transcript') {
					return Tuple.make({skip: item.heading}, Array.empty<typeof item>())
				}
				if (skip > 0 || item.heading === 1) return Tuple.make({skip}, Array.empty<typeof item>())
				return Tuple.make({skip: 0}, Array.make(item))
			}
			if (state.skip > 0) return Tuple.make(state, Array.empty<typeof item>())
			if (metadataBlock(item.text) || Option.isSome(String.match(item.text, IMAGE_ONLY))) {
				return Tuple.make(state, Array.empty<typeof item>())
			}
			return Tuple.make({skip: 0}, Array.make(item))
		}),
		result => Array.flatten(result[1])
	)
	const description = String.trim(note.summary)
	const unique = Array.filter(
		items,
		(item, index) =>
			!(item.heading === 0 && String.isNonEmpty(description) && String.trim(item.text) === description) &&
			pipe(
				items,
				Array.findFirstIndex(other => other.heading === item.heading && other.text === item.text),
				Option.contains(index)
			)
	)
	const complete = Array.filter(
		unique,
		(item, index) =>
			item.heading !== 0 ||
			(!String.endsWith(item.text, '…') && !String.endsWith(item.text, '...')) ||
			!Array.some(
				unique,
				(other, at) =>
					at !== index &&
					other.heading === 0 &&
					String.includes(other.text, String.replace(item.text, /(?:…|\.\.\.)$/u, ''))
			)
	)
	return pipe(
		complete,
		Array.filter(
			(item, index) =>
				item.heading === 0 ||
				!(
					String.toLowerCase(item.text) === 'description' &&
					(index === 0 || (complete[Number.increment(index)]?.heading ?? 0) > 0)
				)
		),
		Array.map(item => (item.heading > 0 ? `${String.repeat('#', item.heading)} ${item.text}` : item.text)),
		Array.join('\n\n')
	)
}
