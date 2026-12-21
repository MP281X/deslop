import {Array, Function, HashSet, Number, Option, Result, String, Tuple, pipe} from 'effect'

import {commentOf} from './content.ts'
import type {Note} from './contract.ts'
import {MARKDOWN_HEADING, X_MEDIA_LINK, markdownSections, namesLink} from './shared.ts'

const LEADING_BREAKS = /^\n+/u
const URL_ONLY = /^https?:\/\/\S+$/u
const AUTHOR_URL = /^[^\n]+ · https?:\/\/\S+$/u
const FENCE = /^\s*(?<fence>`{3,}|~{3,})/u
// A post a read quoted, by its author's handle.
const POST_AUTHOR = /^(?:Quoting )?\*\*[^*\n]*\(@(?<handle>\w+)\)\*\*/u
const STATUS_ID = /\/status\/(?<id>\d+)/u
const LINK_LINE = /^\[(?<text>[^\]\n]+)\]\((?<url>[^)\s]+)\)$/u
// A line of pictures alone, such as a post's photos.
const PICTURE_LINE = /^(?:!\[[^\]\n]*\]\([^)\s]+\)\s*)+$/u
const MEDIA_DETAILS = /^[^\n]+,\s*\d{4}-\d{2}-\d{2},\s*\d{2}:\d{2}$/u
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

// A document without the quote an earlier read opened it with when the shared words held nothing but links. That read took only the stored, cleaned link out of them, so the quote kept another link or the query the cleaning dropped, as `> ?s=12`. Only that exact quote goes, rebuilt from the note's own shared words and link; a quote with words of the owner's stays.
export function withoutLinkQuote(document: string, shared: {readonly text: string; readonly url: string}) {
	const words = String.trim(shared.text)
	const quote = `> ${String.trim(String.replaceAll(words, shared.url, ''))}`
	const opens = document === quote || String.startsWith(document, `${quote}\n`)
	if (quote === '> ' || String.isNonEmpty(commentOf(words)) || !opens) return document
	return pipe(document, String.slice(quote.length), String.replace(LEADING_BREAKS, ''))
}

function groupOf(line: string, pattern: RegExp, name: string) {
	return pipe(
		line,
		String.match(pattern),
		Option.flatMap(found => Option.fromUndefinedOr(found.groups?.[name]))
	)
}

// The address a line of its own links under its own address as its text.
function bareLink(line: string) {
	return pipe(
		String.trimEnd(line),
		String.match(LINK_LINE),
		Option.filter(found => found.groups?.['text'] === found.groups?.['url']),
		Option.flatMap(found => Option.fromUndefinedOr(found.groups?.['url']))
	)
}

// A document without the lines `keep` drops outside code, nor the paragraphs they leave empty; code keeps every line. Lines are read in order, each with the state the lines before it left: a fence opens or closes code.
function withoutLines<State extends {readonly fence: string}>(
	document: string,
	start: NoInfer<State>,
	keep: (state: State, line: string) => readonly [State, Option.Option<string>]
) {
	const [, paragraphs] = pipe(
		document,
		String.split('\n\n'),
		Array.mapAccum(start, (before, paragraph) => {
			const [after, lines] = pipe(
				paragraph,
				String.split('\n'),
				Array.mapAccum(before, (state: State, line: string) =>
					Option.match(groupOf(line, FENCE, 'fence'), {
						onNone: () => (String.isNonEmpty(state.fence) ? Tuple.make(state, Option.some(line)) : keep(state, line)),
						onSome: fence => {
							const opens = String.isEmpty(state.fence)
							const closes = fence[0] === state.fence[0] && fence.length >= state.fence.length
							const next = opens ? fence : ''
							return Tuple.make(opens || closes ? {...state, fence: next} : state, Option.some(line))
						}
					})
				)
			)
			const kept = Array.getSomes(lines)
			return Tuple.make(
				after,
				String.isNonEmpty(paragraph) && Array.isReadonlyArrayEmpty(kept)
					? Option.none()
					: Option.some(Array.join(kept, '\n'))
			)
		})
	)
	return Array.join(Array.getSomes(paragraphs), '\n\n')
}

// A document without the lines of their own linking a post's own photo or video by its address, as an earlier read put one under the post that shows it, nor the paragraphs they leave empty; a line naming another post stays, and code keeps every line. A post sets whose words follow. A link is the post's own when it names the post above it by handle, or by id the saved post or a post the document read, as its byline says.
export function withoutMediaLinks(document: string, url: string) {
	const read = pipe(
		String.split(document, '\n'),
		Array.filter(line => AUTHOR_URL.test(line)),
		Array.prepend(url),
		Array.filterMap(line => Result.fromOption(groupOf(line, STATUS_ID, 'id'), Function.constUndefined)),
		HashSet.fromIterable
	)
	return withoutLines(
		document,
		{author: '', fence: ''},
		(state: {readonly author: string; readonly fence: string}, line: string) =>
			Option.match(groupOf(line, POST_AUTHOR, 'handle'), {
				onNone: () => {
					const own = pipe(
						bareLink(line),
						Option.flatMap(String.match(X_MEDIA_LINK)),
						Option.exists(
							found =>
								String.toLowerCase(found.groups?.['handle'] ?? '') === state.author ||
								HashSet.has(read, found.groups?.['id'] ?? '')
						)
					)
					return Tuple.make(
						state,
						Option.filter(Option.some(line), () => !own)
					)
				},
				onSome: screenName => Tuple.make({...state, author: String.toLowerCase(screenName)}, Option.some(line))
			})
	)
}

// A document without the lines of their own linking an address the post above them already names in its words, as an earlier read put each link of an X post under it whole; a link the words only show shortened stays, as does one in code. A post's byline or a heading starts the words a link is checked against.
export function withoutRepeatedLinks(document: string) {
	return withoutLines(
		document,
		{fence: '', post: false, words: ''},
		(state: {readonly fence: string; readonly post: boolean; readonly words: string}, line: string) => {
			// A post's byline starts its words; a heading starts a section, and only a post's own lines are read for its links.
			if (POST_AUTHOR.test(line)) return Tuple.make({...state, post: true, words: line}, Option.some(line))
			if (MARKDOWN_HEADING.test(line)) return Tuple.make({...state, post: false, words: ''}, Option.some(line))
			return Option.match(bareLink(line), {
				onNone: () =>
					Tuple.make(PICTURE_LINE.test(line) ? state : {...state, words: `${state.words}\n${line}`}, Option.some(line)),
				onSome: url =>
					Tuple.make(
						state,
						Option.filter(Option.some(line), () => !(state.post && namesLink(state.words, url)))
					)
			})
		}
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

// What the reader shows of a note: its own Markdown including safe links and images, without the title above, source metadata, the transcript the agent reads, a description already under the title, or a Description heading that only opens its words or heads nothing.
export function articleOf(note: Note) {
	const items = pipe(
		markdownSections(documentOf(note)),
		Array.map(block =>
			pipe(
				block,
				String.match(MARKDOWN_HEADING),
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
			if (metadataBlock(item.text)) {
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
