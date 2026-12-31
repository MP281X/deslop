import {Array, Number, Option, Predicate, Schema, String, Struct, Tuple, flow, pipe} from 'effect'

import {UiSchema} from 'effect/ui'

// Markdown as an AI writes it, for the web and the iPhone alike: the forms it uses, each a block of its own. Text keeps its inline Markdown, which `inlinesOf` reads.

const FENCE = /^\s*(?:`{3,}|~{3,})/u
const HEADING = /^ {0,3}(?<marks>#{1,6})\s+(?<title>.+?)(?:\s+#+)?\s*$/u
const LINE = /^(?<indent>\s*)(?:[-*+]|(?<number>\d+)[.)])\s+(?<text>.*)$/u
const PICTURE = /^\s*!\[(?<label>[^\]]*)\]\(picture:(?<position>\d+)\)\s*$/u
const QUOTE = /^\s*>\s?/u
const RULE = /^\s*(?:-\s*){3,}$|^\s*(?:\*\s*){3,}$|^\s*(?:_\s*){3,}$/u
const TABLE = /^\s*\|/u
const ADDRESS =
	/(?:https?:\/\/|(?<![\w@./-])(?=(?:[a-z\d-]+\.)+(?:ai|app|co|com|design|dev|gg|io|me|net|org|studio|xyz)(?:\/|(?![\w@-]|\.\w))))[^\s<>()[\]"|`*]*[^\s<>()[\]"|`*.,;:!?]/u
const BLOCKS = [FENCE, HEADING, LINE, PICTURE, QUOTE, RULE, TABLE]
const WHOLE_ADDRESS = new RegExp(`^${ADDRESS.source}$`, 'iu')
const INLINE = new RegExp(
	pipe(
		[
			/`?(?<hex>#[\da-f]{6})(?![\w-])`?/u,
			/(?<ticks>`+)(?<code>.+?)\k<ticks>/u,
			/\[(?<label>[^\]]+)\]\((?<href>(?:[^()\s]|\([^()\s]*\))+)\)/u,
			/(?<br><br\s*\/?>)/u,
			/\*\*(?<strong>.+?)\*\*/u,
			// The other mark may stand within, as in an address.
			/(?<![\w*])(?<mark>[*_])(?<emphasis>(?!\s)(?:(?!\k<mark>)[\s\S])+(?<!\s))\k<mark>(?![\w*])/u,
			ADDRESS
		],
		Array.map(Struct.get('source')),
		Array.join('|')
	),
	'giu'
)

// A colour by its name and hex code.
export class Swatch extends Schema.Class<Swatch, {readonly brand: unique symbol}>('markdown/Swatch')({
	hex: Schema.String,
	name: Schema.String
}) {
	// Lines that only name colours are their samples.
	static all(lines: readonly string[]) {
		return pipe(
			Array.map(lines, line =>
				pipe(
					line,
					// Whatever stands between and around the two.
					String.match(
						/^[\s*`:(–—-]*(?<name>[\p{L}\d][^#|]{0,40}?)[\s*`:(–—-]*(?<hex>#(?:[\da-f]{6}|[\da-f]{3}))[\s*`).]*$/iu
					),
					Option.flatMapNullishOr(Struct.get('groups'))
				)
			),
			Option.all,
			Option.filter(colours => colours.length > 1),
			Option.map(Array.map(found => Swatch.make({hex: found['hex'] ?? '', name: found['name'] ?? ''})))
		)
	}
}

// One line of a list: how deep it stands, and its number where the list has an order.
export class ListLine extends Schema.Class<ListLine, {readonly brand: unique symbol}>('markdown/ListLine')({
	depth: Schema.Int,
	number: Schema.Option(Schema.String),
	text: Schema.String
}) {
	// A line without a mark of its own goes on with the one above.
	static all(lines: readonly string[]) {
		return Array.chop(lines, left => {
			const [more, rest] = Array.span(Array.tailNonEmpty(left), line => !LINE.test(line))
			const found = LINE.exec(Array.headNonEmpty(left))?.groups ?? {}
			return [
				ListLine.make({
					depth: Number.min(2, Math.floor((found['indent'] ?? '').length / 2)),
					number: Option.fromUndefinedOr(found['number']),
					text: Array.join([found['text'] ?? '', ...Array.map(more, String.trim)], '\n')
				}),
				rest
			]
		})
	}
}

type Block = typeof Block.Type
export const Block = UiSchema.TaggedEnum({
	Code: {text: Schema.String},
	Heading: {minor: Schema.Boolean, text: Schema.String},
	List: {lines: Schema.Array(ListLine)},
	Paragraph: {text: Schema.String},
	Picture: {label: Schema.String, position: Schema.Int},
	Quote: {text: Schema.String},
	Swatches: {colours: Schema.Array(Swatch)},
	Table: {head: Schema.Array(Schema.String), rows: Schema.Array(Schema.Array(Schema.String))}
})

export const Inline = UiSchema.TaggedEnum({
	Code: {text: Schema.String},
	// A hex code, for a sample beside it.
	Colour: {hex: Schema.String},
	Emphasis: {text: Schema.String},
	Link: {href: Schema.String, text: Schema.String},
	Plain: {text: Schema.String},
	Strong: {text: Schema.String}
})

// By place, as Hermes names no group of a `matchAll`: in the order they stand in `INLINE`.
function inlineOf(found: RegExpMatchArray) {
	const [text, hex, , code, label, href, br, strong, , emphasis] = found
	if (Predicate.isNotUndefined(br)) return Inline.Plain({text: '\n'})
	if (Predicate.isNotUndefined(hex)) return Inline.Colour({hex})
	if (Predicate.isNotUndefined(strong)) return Inline.Strong({text: strong})
	if (Predicate.isNotUndefined(emphasis)) return Inline.Emphasis({text: emphasis})
	const words = label ?? code ?? text
	// A link leads to the web alone, whatever a saved page wrote.
	return pipe(
		href ?? words,
		Option.liftPredicate(address => WHOLE_ADDRESS.test(String.replaceAll(address, /[()]/gu, ''))),
		Option.map(String.replace(/^(?!https?:)/iu, 'https://')),
		Option.match({
			onNone: () => (Predicate.isUndefined(code) ? Inline.Plain({text: words}) : Inline.Code({text: words})),
			onSome: address => Inline.Link({href: address, text: words})
		})
	)
}

function plain(text: string) {
	return String.isEmpty(text) ? [] : [Inline.Plain({text})]
}

// The marks within one text. What a strong word or a link says may have marks of its own.
export function inlinesOf(text: string) {
	const [end, parts] = Array.mapAccum(Array.fromIterable(String.matchAll(text, INLINE)), 0, (from, found) => [
		(found.index ?? 0) + found[0].length,
		[...plain(String.slice(text, from, found.index)), inlineOf(found)]
	])
	return [...Array.flatten(parts), ...plain(String.slice(text, end))]
}

function goesOn(line: string) {
	return String.isNonEmpty(String.trim(line)) && !Array.some(BLOCKS, start => start.test(line))
}

function singleLine(line: string) {
	const found = (HEADING.exec(line) ?? PICTURE.exec(line))?.groups ?? {}
	const title = found['title']
	if (Predicate.isNotUndefined(title)) {
		return Option.some<Block>(Block.Heading({minor: (found['marks'] ?? '').length > 2, text: title}))
	}
	return Option.map(Number.parse(found['position'] ?? ''), position =>
		Block.Picture({label: found['label'] ?? '', position})
	)
}

// The same palette can arrive as rows of a table or items of a list.
function palette(lines: readonly string[], fallback: () => Block) {
	return Option.some<Block>(
		Option.match(Swatch.all(lines), {onNone: fallback, onSome: colours => Block.Swatches({colours})})
	)
}

// The block some lines open with, and the lines after it; none for a rule or an empty line.
function blockOf(lines: Array.NonEmptyReadonlyArray<string>) {
	const line = Array.headNonEmpty(lines)
	const later = Array.tailNonEmpty(lines)
	if (FENCE.test(line)) {
		const [code, rest] = Array.span(later, next => !FENCE.test(next))
		const indent = String.length(line) - String.length(String.trimStart(line))
		const text = pipe(code, Array.map(String.replace(new RegExp(`^\\s{0,${indent}}`, 'u'), '')), Array.join('\n'))
		return Tuple.make(Option.some<Block>(Block.Code({text})), Array.drop(rest, 1))
	}
	if (TABLE.test(line)) {
		const [rows, rest] = Array.span(lines, next => TABLE.test(next))
		const [head = [], , ...body] = Array.map(rows, row =>
			pipe(
				row,
				String.trim,
				String.replaceAll(/^\||(?<!\\)\|$/gu, ''),
				// An escaped bar is the cell's own.
				String.split(/(?<!\\)\|/u),
				Array.map(flow(String.replaceAll('\\|', '|'), String.trim))
			)
		)
		return Tuple.make(
			palette(Array.map(body, Array.join(' ')), () => Block.Table({head, rows: body})),
			rest
		)
	}
	if (QUOTE.test(line)) {
		const [quote, rest] = Array.span(lines, next => QUOTE.test(next))
		return Tuple.make(
			Option.some<Block>(Block.Quote({text: pipe(quote, Array.map(String.replace(QUOTE, '')), Array.join('\n'))})),
			rest
		)
	}
	if (LINE.test(line) && !RULE.test(line)) {
		const [more, rest] = Array.span(later, next => LINE.test(next) || (String.startsWith(next, ' ') && goesOn(next)))
		const items = ListLine.all([line, ...more])
		return Tuple.make(
			palette(Array.map(items, Struct.get('text')), () => Block.List({lines: items})),
			rest
		)
	}
	if (goesOn(line)) {
		const [more, rest] = Array.span(later, goesOn)
		return Tuple.make(Option.some<Block>(Block.Paragraph({text: Array.join([line, ...more], '\n')})), rest)
	}
	return Tuple.make(singleLine(line), later)
}

// Pull inline pictures out only in prose, never in a code span or a fenced block.
function proseLines(state: {readonly fenced: boolean}, line: string) {
	if (FENCE.test(line)) return Tuple.make({fenced: !state.fenced}, [line])
	if (state.fenced || !String.includes(line, '](picture:')) return Tuple.make(state, [line])
	const [end, parts] = pipe(
		String.matchAll(line, /(?<ticks>`+).+?\k<ticks>|(?<=[^\s|][^|]*)!\[[^\]]*\]\(picture:\d+\)/gu),
		Array.filter(part => String.startsWith(part[0], '!')),
		Array.mapAccum(0, (from, part) => [
			(part.index ?? 0) + part[0].length,
			[String.slice(line, from, part.index), part[0]]
		])
	)
	return Tuple.make(state, [...Array.flatten(parts), String.slice(line, end)])
}

export function blocksOf(text: string) {
	const [, lines] = pipe(text, String.split(/\r?\n/u), Array.mapAccum({fenced: false}, proseLines))
	return pipe(lines, Array.flatten, Array.chop(blockOf), Array.getSomes)
}

type PictureBlock = Extract<Block, {readonly _tag: 'Picture'}>
// A heading's part of a text. `aside` stands small beside its blocks.
type Part = {readonly aside: Option.Option<PictureBlock>; readonly blocks: readonly Block[]}

// Whether a part holds little more than its one picture.
function isLight(part: Part) {
	return (
		Option.isSome(part.aside) &&
		Array.isReadonlyArrayNonEmpty(part.blocks) &&
		part.blocks.length < 5 &&
		!Array.some(part.blocks, Block.isAnyOf(['Code', 'Picture', 'Table']))
	)
}

// A text in the parts its headings make. Where several are light, such as a row of palettes, each has its picture beside its words.
export function partsOf(text: string) {
	const parts = Array.chop(blocksOf(text), left => {
		const [more, rest] = Array.span(Array.tailNonEmpty(left), block => !Block.is('Heading')(block))
		const whole = [Array.headNonEmpty(left), ...more]
		const aside = Array.findFirst(whole, Block.is('Picture'))
		return [
			{
				light: {aside, blocks: Array.filter(whole, block => !Option.contains(aside, block))},
				whole: {aside: Option.none(), blocks: whole}
			},
			rest
		]
	})
	const several = Array.countBy(parts, part => isLight(part.light)) > 1
	return Array.map(parts, part => (several && isLight(part.light) ? part.light : part.whole))
}
