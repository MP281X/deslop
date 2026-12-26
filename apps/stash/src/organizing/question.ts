import {Array, HashSet, Option, String, pipe} from 'effect'

import {fitText} from '#notes/content.ts'
import {canonicalOf, picturesIn, renumberPictures} from '#sources/document.ts'

// A prompt past 100,000 tokens costs a small model five times as much and helps none, so the post and its pictures share what the instructions and tags leave of 95,000.
const ROOM = 92_000
// What a picture takes at the size the AI looks at it.
const PICTURE = 1650
// The most characters of one page the post led to.
const LINKED = 40_000
// Each page a post led to starts with its title and its address, as `section` writes them.
const PAGES = /(?=\n\n## [^\n]+\n\n(?:[^\n]*· )?https?:\/\/\S+\n)/u
const ADDRESS = /https?:\/\/\S+/u
// Its number among the slides would pass for the picture's own.
const SLIDE = /!\[Slide \d+ of \d+\]/gu

type Asked = {
	readonly pages: HashSet.HashSet<string>
	readonly pictures: HashSet.HashSet<number>
	readonly room: number
}

const NOTHING: Asked = {pages: HashSet.empty(), pictures: HashSet.empty(), room: ROOM}

// A document as it is put to the AI: each page and each picture once, cut to what one question may hold. `drawn` says for every picture which one stands for it, itself or its first copy, and none for one that is not shown. It answers with those it sends, too.
export function askedOf(document: string, drawn: readonly Option.Option<number>[]) {
	const [asked, parts] = pipe(
		document,
		String.split(PAGES),
		Array.mapAccum(NOTHING, (state, part, index) => {
			const page = pipe(
				String.match(part, ADDRESS),
				Option.filter(() => index > 0),
				Option.map(found => canonicalOf(found[0]))
			)
			if (Option.exists(page, link => HashSet.has(state.pages, link)) || state.room < PICTURE) return [state, '']
			const text = Option.isSome(page) ? String.slice(part, 0, LINKED) : part
			const fresh = pipe(
				picturesIn(fitText(text, state.room).text),
				Array.flatMap(found => Option.toArray(Option.flatten(Array.get(drawn, found.position)))),
				Array.dedupe,
				Array.filter(position => !HashSet.has(state.pictures, position)),
				Array.take(Math.floor(state.room / PICTURE))
			)
			const fitted = fitText(text, state.room - fresh.length * PICTURE)
			return [
				{
					pages: Option.match(page, {onNone: () => state.pages, onSome: link => HashSet.add(state.pages, link)}),
					pictures: HashSet.union(state.pictures, HashSet.fromIterable(fresh)),
					room: state.room - fresh.length * PICTURE - fitted.tokens
				},
				fitted.text
			]
		})
	)
	const numbers = Array.map(
		drawn,
		Option.filter(position => HashSet.has(asked.pictures, position))
	)
	const markdown = pipe(parts, Array.join(''), String.replaceAll(SLIDE, '![]'))
	return {markdown: renumberPictures(markdown, numbers), numbers}
}
