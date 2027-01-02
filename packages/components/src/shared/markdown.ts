import {
	Array,
	Function,
	MutableHashSet,
	Number,
	Option,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	Tuple,
	flow,
	pipe
} from 'effect'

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

// A picture by its place among those of the text, and its width over its height as it is drawn.
export class Picture extends Schema.Class<Picture, {readonly brand: unique symbol}>('markdown/Picture')({
	label: Schema.String,
	position: Schema.Int,
	shape: Schema.Finite
}) {}

export type Block = typeof Block.Type
export const Block = UiSchema.TaggedEnum({
	Code: {text: Schema.String},
	Heading: {minor: Schema.Boolean, text: Schema.String},
	List: {lines: Schema.Array(ListLine)},
	Paragraph: {text: Schema.String},
	// Side by side at one height, as wide together as their words.
	Pictures: {pictures: Schema.Array(Picture)},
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
		Block.Pictures({pictures: [Picture.make({label: found['label'] ?? '', position, shape: 1})]})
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

// A banner or a long page is cut, and shown whole once it is opened.
const SHAPES = {maximum: 2.4, minimum: 9 / 16}
// One alone in its row stands less tall.
const ALONE = 3 / 4
// How wide a row is for its height before it ends, and where many pictures are left, which then stand smaller.
const ROW = {few: 1.5, many: 3}
const MANY = 12
// About how many letters one cell holds before its next block starts another.
const FULL = 700
// How many columns of a table one column of the page holds.
const WIDE = 4
// What a line of code or a row of a table takes, in letters.
const LINE_LETTERS = 44

// Pictures in rows that each fill their width. The last few join the row before, where they would stand too large.
function rowsOf(pictures: readonly Picture[], wide: number) {
	function width(row: readonly Picture[]) {
		return Number.sumAll(Array.map(row, Struct.get('shape')))
	}
	const rows = Array.reduce(pictures, Array.empty<readonly Picture[]>(), (before, picture) => {
		const last = Array.last(before)
		return Option.exists(last, row => width(row) < wide)
			? [...Array.dropRight(before, 1), [...Option.getOrElse(last, Array.empty<Picture>), picture]]
			: [...before, [picture]]
	})
	const last = rows.at(-1) ?? []
	const joined =
		rows.length > 1 && width(last) < wide / 2 ? [...Array.dropRight(rows, 2), [...(rows.at(-2) ?? []), ...last]] : rows
	return Array.map(joined, row =>
		Block.Pictures({
			pictures: Array.map(row, picture =>
				row.length > 1 ? picture : Picture.make({...picture, shape: Number.max(ALONE, picture.shape)})
			)
		})
	)
}

function lettersOf(block: Block) {
	return Block.match(block, {
		Code: code => String.split(code.text, '\n').length * LINE_LETTERS,
		Heading: Function.constant(0),
		List: list => Number.sumAll(Array.map(list.lines, line => Number.max(LINE_LETTERS, line.text.length))),
		Paragraph: paragraph => paragraph.text.length,
		Pictures: Function.constant(0),
		Quote: quote => quote.text.length,
		Swatches: swatches => swatches.colours.length * LINE_LETTERS,
		Table: table => table.rows.length * LINE_LETTERS
	})
}

const isHeading = Block.is('Heading')
const isPictures = Block.is('Pictures')

// Whether a cell has all it holds, so that this block starts the next: at a heading, once its words have their pictures, and where it would grow long.
function isWhole(cell: readonly Block[], next: Block) {
	const words = Array.filter(cell, block => !isHeading(block) && !isPictures(block))
	if (Array.every(cell, isHeading)) return false
	if (isHeading(next)) return true
	const letters = Number.sumAll(Array.map(cell, lettersOf))
	return Array.isReadonlyArrayEmpty(words)
		? isPictures(next)
		: Option.exists(Array.last(cell), isPictures) || letters + lettersOf(next) > FULL
}

// Whether a cell reads well only over two columns.
export function isWide(cell: readonly Block[]) {
	return Array.some(cell, block => Block.is('Table')(block) && block.head.length > WIDE)
}

export type CellOptions = {
	// The picture shown over the text already.
	readonly lead: Option.Option<number>
	// How many there are, each shown once: the ones the text does not place come after it.
	readonly pictures: number
	readonly shapes: Readonly<Record<string, number>>
}

// A text in the cells a page packs: a heading with its lines, some words with the pictures they are about, or a row of pictures. None is long, so that they close up.
export function cellsOf(text: string, options: CellOptions) {
	const seen = MutableHashSet.fromIterable(Option.toArray(options.lead))
	// Each at its first place, and with its shape.
	function fresh(pictures: readonly Picture[]) {
		return pipe(
			pictures,
			Array.filter(picture => {
				const isNew = picture.position < options.pictures && !MutableHashSet.has(seen, picture.position)
				MutableHashSet.add(seen, picture.position)
				return isNew
			}),
			Array.map(picture =>
				Picture.make({
					...picture,
					shape: pipe(
						Record.get(options.shapes, `${picture.position}`),
						Option.getOrElse(Function.constant(1)),
						Number.clamp(SHAPES)
					)
				})
			)
		)
	}
	const blocks = Array.chop(blocksOf(text), (left): [readonly Block[], readonly Block[]] => {
		const [together, rest] = Array.span(left, isPictures)
		return Array.isReadonlyArrayEmpty(together)
			? [[Array.headNonEmpty(left)], Array.tailNonEmpty(left)]
			: [rowsOf(fresh(Array.flatMap(together, Struct.get('pictures'))), ROW.few), rest]
	})
	const cells = Array.reduce(Array.flatten(blocks), Array.empty<readonly Block[]>(), (before, block) => {
		const last = before.at(-1) ?? []
		return Array.isReadonlyArrayEmpty(before) || isWhole(last, block)
			? [...before, [block]]
			: [...Array.dropRight(before, 1), [...last, block]]
	})
	const left = fresh(
		Array.makeBy(options.pictures, position =>
			Picture.make({label: `Picture ${Number.increment(position)}`, position, shape: 1})
		)
	)
	return [...cells, ...Array.map(rowsOf(left, left.length > MANY ? ROW.many : ROW.few), row => [row])]
}
