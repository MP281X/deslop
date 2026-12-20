import {
	Array,
	Effect,
	FileSystem,
	Function,
	HashMap,
	HashSet,
	MutableHashMap,
	Number,
	Option,
	Path,
	Predicate,
	Record,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'

const AGENT_TEXT_PATHS = [':(glob)agents/**/*.md', 'AGENTS.md', ':(glob)**/AGENTS.md'] as const

type Fence = {readonly char: string; readonly length: number}
type CodeSpanPart = {readonly code: boolean; readonly raw: string; readonly text: string}

function decodeComponent(value: string) {
	return Option.getOrElse(Option.liftThrowable(decodeURIComponent)(value), () => value)
}

function fenceMatch(line: string, pattern: RegExp) {
	return pipe(
		String.match(line, pattern),
		Option.flatMapNullishOr(found => found.groups?.['fence']),
		Option.map(marker => ({char: String.slice(marker, 0, 1), length: marker.length}))
	)
}

// Blank out YAML frontmatter and fenced code blocks while keeping exact 1-based line numbers.
function stripBlocks(text: string) {
	const raw = pipe(text, String.split('\n'), Array.map(String.replace(/\r$/u, '')))
	return pipe(
		Option.exists(Array.head(raw), line => String.trim(line) === '---')
			? Array.findFirstIndex(raw, (line, index) => {
					const trimmed = String.trim(line)
					return index > 0 && (trimmed === '---' || trimmed === '...')
				})
			: Option.none<number>(),
		Option.match({onNone: () => raw, onSome: end => Array.map(raw, (line, index) => (index <= end ? '' : line))}),
		Array.mapAccum(Option.none<Fence>(), (fence, line) =>
			Option.match(fence, {
				onNone: () => {
					const opening = Option.orElse(fenceMatch(line, /^\s*(?<fence>`{3,})[^`]*$/u), () =>
						fenceMatch(line, /^\s*(?<fence>~{3,})/u)
					)
					return Option.isSome(opening) ? Tuple.make(opening, '') : Tuple.make(Option.none<Fence>(), line)
				},
				onSome: open => {
					const closed = Option.exists(
						fenceMatch(line, /^\s*(?<fence>`{3,}|~{3,})\s*$/u),
						found => found.char === open.char && found.length >= open.length
					)
					return Tuple.make(closed ? Option.none<Fence>() : fence, '')
				}
			})
		)
	)[1]
}

function isEscaped(text: string, index: number) {
	return pipe(
		text,
		String.slice(0, index),
		String.match(/\\+$/u),
		Option.exists(found => found[0].length % 2 === 1)
	)
}

// Transform Markdown prose while keeping inline code spans separate; code spans never cross blank lines.
function mapCodeSpans(text: string, render: (part: CodeSpanPart) => string) {
	const runs = pipe(
		text,
		String.matchAll(/`+/gu),
		Array.fromIterable,
		Array.map(found => ({index: found.index ?? 0, length: found[0].length}))
	)
	const [tailCursor, chunks] = Array.mapAccum(runs, 0, (cursor, run, runIndex) => {
		if (run.index < cursor) return Tuple.make(cursor, '')
		const escaped = isEscaped(text, run.index)
		const openerStart = escaped ? Number.increment(run.index) : run.index
		const openerLength = escaped ? Number.decrement(run.length) : run.length
		if (openerLength <= 0) return Tuple.make(cursor, '')
		const openerEnd = openerStart + openerLength
		const paragraphEnd = pipe(
			text,
			String.slice(openerEnd),
			String.match(/\n[ \t]*\n/u),
			Option.match({onNone: () => text.length, onSome: found => openerEnd + (found.index ?? 0)})
		)
		const end = pipe(
			runs,
			Array.drop(Number.increment(runIndex)),
			Array.findFirst(candidate => candidate.index < paragraphEnd && candidate.length === openerLength),
			Option.getOrUndefined
		)
		if (Predicate.isUndefined(end)) return Tuple.make(cursor, '')
		const endOffset = end.index + end.length
		const plain = String.slice(text, cursor, openerStart)
		return Tuple.make(
			endOffset,
			`${render({code: false, raw: plain, text: plain})}${render({
				code: true,
				raw: String.slice(text, openerStart, endOffset),
				text: String.slice(text, openerEnd, end.index)
			})}`
		)
	})
	const tail = String.slice(text, tailCursor)
	return Array.join([...chunks, render({code: false, raw: tail, text: tail})], '')
}

function uniqueSlug(existing: HashSet.HashSet<string>, base: string, suffix: number): string {
	const candidate = suffix === 0 ? base : `${base}-${suffix}`
	return HashSet.has(existing, candidate) ? uniqueSlug(existing, base, Number.increment(suffix)) : candidate
}

function acceptRelativeDestination(raw: string, options: {readonly angled: boolean}) {
	const unescaped = String.replaceAll(raw, /\\(?<char>[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/gu, '$1')
	if (String.isEmpty(unescaped)) return Option.none()
	if (options.angled && Option.isNone(String.match(unescaped, /[./#]/u))) return Option.none()
	if (!options.angled && Option.isSome(String.match(unescaped, /<[^<>\s]+>/u))) return Option.none()
	if (Option.isSome(String.match(unescaped, /^(?:[a-z][a-z0-9+.-]*:|\/\/)/iu)) || String.startsWith(unescaped, '/')) {
		return Option.none()
	}
	return Option.some(unescaped)
}

function extractInlineLink(prose: string, at: number) {
	if (isEscaped(prose, at)) return Option.none()
	const paragraphStart = pipe(
		prose,
		String.slice(0, at),
		String.matchAll(/\n[ \t]*\n/gu),
		Array.fromIterable,
		Array.last,
		Option.match({onNone: Function.constant(0), onSome: found => (found.index ?? 0) + found[0].length})
	)
	const segment = String.slice(prose, paragraphStart, at)
	const open = Option.getOrUndefined(
		pipe(
			segment,
			String.matchAll(/[[\]]/gu),
			Array.fromIterable,
			Array.filter(found => !isEscaped(segment, found.index ?? 0)),
			Array.reverse,
			Array.reduce({depth: 0, found: Option.none<number>()}, (state, bracket) => {
				if (Option.isSome(state.found)) return state
				if (bracket[0] === ']') return {...state, depth: Number.increment(state.depth)}
				return state.depth === 0
					? {depth: 0, found: Option.some(paragraphStart + (bracket.index ?? 0))}
					: {...state, depth: Number.decrement(state.depth)}
			})
		).found
	)
	if (
		Predicate.isUndefined(open) ||
		(open > 0 && pipe(prose, String.slice(Number.decrement(open), open), String.match(/[A-Za-z0-9]/u), Option.isSome))
	) {
		return Option.none()
	}
	const afterParen = String.trimStart(String.slice(prose, at + 2))
	return Option.map(
		String.startsWith(afterParen, '<')
			? pipe(
					String.match(
						afterParen,
						/^<(?<target>[^<>\r\n]+)>(?:\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\)))?\s*\)/u
					),
					Option.flatMapNullishOr(matched => matched.groups?.['target']),
					Option.flatMap(target => acceptRelativeDestination(target, {angled: true}))
				)
			: pipe(
					String.match(
						afterParen,
						/^(?<target>(?:\\.|[^\s()\\]|\((?:\\.|[^\s()\\])*\))+)(?:\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\)))?\s*\)/u
					),
					Option.flatMapNullishOr(matched => matched.groups?.['target']),
					Option.flatMap(target => acceptRelativeDestination(target, {angled: false}))
				),
		value => ({destination: value, line: pipe(prose, String.slice(0, at), String.split('\n'), Array.length)})
	)
}

const slugsFor = Effect.fnUntraced(function* (
	fs: FileSystem.FileSystem,
	knownFiles: HashMap.HashMap<string, string>,
	slugCache: MutableHashMap.MutableHashMap<string, Option.Option<HashSet.HashSet<string>>>,
	target: string
) {
	const cached = Option.getOrUndefined(MutableHashMap.get(slugCache, target))
	if (Predicate.isNotUndefined(cached)) return cached
	const content = Option.getOrUndefined(
		yield* pipe(
			knownFiles,
			HashMap.get(target),
			Option.match({onNone: () => Effect.option(fs.readFileString(target)), onSome: Effect.succeedSome})
		)
	)
	if (Predicate.isUndefined(content)) {
		MutableHashMap.set(slugCache, target, Option.none())
		return Option.none<HashSet.HashSet<string>>()
	}
	const lines = stripBlocks(content)
	const fromHeadings = pipe(
		lines,
		Array.flatMap(line => {
			const heading = Option.getOrUndefined(
				String.match(line, /^\s{0,3}(?:>\s*)*#{1,6}[ \t]+(?<heading>.+?)(?:[ \t]+#+[ \t]*)?$/u)
			)?.groups?.['heading']
			return Predicate.isNotUndefined(heading) ? [heading] : []
		}),
		Array.map(heading =>
			pipe(
				mapCodeSpans(heading, part =>
					part.code
						? part.text
						: pipe(
								part.text,
								String.replaceAll(/!?\[(?<label>[^\]]*)\]\([^)]*\)/gu, '$1'),
								String.replaceAll(/<[^>]+>/gu, ''),
								String.replaceAll('&amp;', '&'),
								String.replaceAll('&lt;', '<'),
								String.replaceAll('&gt;', '>'),
								String.replaceAll('&quot;', '"'),
								String.replaceAll('&#39;', "'"),
								String.replaceAll('&apos;', "'"),
								String.replaceAll('*', ''),
								String.replaceAll(/(?<!\w)_(?<emph>[^_\s](?:[^_]*[^_\s])?)_(?!\w)/gu, '$1')
							)
				),
				String.trim,
				String.toLowerCase,
				String.replaceAll(/[^\p{L}\p{N} _-]/gu, ''),
				String.replaceAll(' ', '-')
			)
		),
		Array.filter(String.isNonEmpty),
		Array.reduce(HashSet.empty<string>(), (current, base) => HashSet.add(current, uniqueSlug(current, base, 0)))
	)
	const slugs = Option.some(
		Array.reduce(
			pipe(
				lines,
				Array.flatMap(line =>
					Array.fromIterable(String.matchAll(line, /<[a-z][^>]*\s(?:id|name)=["'](?<id>[^"']+)["']/giu))
				),
				Array.flatMap(found =>
					Option.toArray(Option.map(Option.fromUndefinedOr(found.groups?.['id']), String.toLowerCase))
				)
			),
			fromHeadings,
			(current, id) => HashSet.add(current, id)
		)
	)
	MutableHashMap.set(slugCache, target, slugs)
	return slugs
})

export const agentTextFindings = Effect.fn('AgentText.agentTextFindings')(function* (files: readonly string[]) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const entries = yield* pipe(
		Array.dedupe(files),
		Effect.filter(fs.exists),
		Effect.flatMap(
			Effect.forEach(file => Effect.map(fs.readFileString(file), text => ({file, text})), {concurrency: 1})
		)
	)
	// An agent reads the repository's instructions together, so a sentence of eight or more words written twice is said once; each app's own AGENTS.md stands alone, as does the app template's that `vp create app` copies, so apps may repeat one another.
	const duplicates = pipe(
		Array.groupBy(
			pipe(
				entries,
				Array.flatMap(entry =>
					pipe(
						entry.text,
						String.split('\n'),
						Array.map((line, index) => ({at: `${entry.file}:${Number.increment(index)}`, line}))
					)
				),
				Array.flatMap(entry =>
					pipe(
						String.split(entry.line, /(?<=[.;:])\s+/u),
						Array.map(sentence =>
							pipe(
								sentence,
								String.toLowerCase,
								String.replaceAll(/[^a-z0-9 ]/gu, ''),
								String.split(' '),
								Array.filter(String.isNonEmpty),
								Array.join(' ')
							)
						),
						Array.filter(sentence => Array.length(String.split(sentence, ' ')) >= 8),
						Array.map(sentence => ({at: entry.at, sentence}))
					)
				)
			),
			Struct.get('sentence')
		),
		Record.values,
		Array.filter(
			group =>
				group.length > 1 &&
				!Array.every(
					group,
					entry => String.startsWith(entry.at, 'apps/') || String.startsWith(entry.at, 'tools/create/app/template/')
				)
		),
		Array.map(
			group =>
				`${pipe(
					group,
					Array.map(Struct.get('at')),
					Array.join(', ')
				)}: duplicate sentence "${group[0].sentence}" — keep it once in the file every reader loads.`
		)
	)
	const knownFiles = HashMap.fromIterable(Array.map(entries, entry => Tuple.make(entry.file, entry.text)))
	const slugCache = MutableHashMap.empty<string, Option.Option<HashSet.HashSet<string>>>()

	const links = yield* pipe(
		entries,
		Array.flatMap(entry => {
			const prose = mapCodeSpans(Array.join(stripBlocks(entry.text), '\n'), part =>
				part.code ? String.replaceAll(part.raw, /[^\n]/gu, ' ') : part.text
			)
			const inlineLinks = pipe(
				prose,
				String.matchAll(/\]\(/gu),
				Array.fromIterable,
				Array.flatMap(found => Option.toArray(extractInlineLink(prose, found.index ?? 0)))
			)
			const referenceLinks = pipe(
				prose,
				String.split('\n'),
				Array.flatMap((line, index) => {
					const found = Option.getOrUndefined(
						String.match(
							line,
							/^\s{0,3}\[(?!\^)[^\]]+\]:[ \t]*(?:<(?<angle>[^<>\r\n]+)>|(?<plain>\S+))(?:[ \t]+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\)))?[ \t]*$/u
						)
					)
					if (Predicate.isUndefined(found)) return []
					const angle = found.groups?.['angle']
					const destination = Option.getOrUndefined(
						Predicate.isNotUndefined(angle)
							? acceptRelativeDestination(angle, {angled: true})
							: acceptRelativeDestination(found.groups?.['plain'] ?? '', {angled: false})
					)
					return Predicate.isNotUndefined(destination) ? [{destination, line: Number.increment(index)}] : []
				})
			)
			return Array.map([...inlineLinks, ...referenceLinks], link => ({...link, file: entry.file}))
		}),
		Effect.forEach(
			Effect.fnUntraced(function* (link) {
				const hashIndex = String.indexOf(link.destination, '#')
				const decodedPath = decodeComponent(
					pipe(
						hashIndex,
						Option.match({onNone: () => link.destination, onSome: index => String.slice(link.destination, 0, index)}),
						String.split('?')
					)[0]
				)
				const target = String.isEmpty(decodedPath)
					? link.file
					: path.normalize(path.join(path.dirname(link.file), decodedPath))
				if (target === '..' || String.startsWith(target, '../')) {
					return Option.some(
						`${link.file}:${link.line}: broken relative link "${link.destination}" — resolves outside the repository.`
					)
				}
				if (String.isNonEmpty(decodedPath) && !HashMap.has(knownFiles, target) && !(yield* fs.exists(target))) {
					return Option.some(
						`${link.file}:${link.line}: broken relative link "${link.destination}" — "${target}" does not exist.`
					)
				}
				const fragment = Option.getOrUndefined(
					Option.map(hashIndex, index => String.slice(link.destination, Number.increment(index)))
				)
				if (Predicate.isUndefined(fragment)) return Option.none<string>()
				if (String.isEmpty(fragment)) {
					return Option.some(`${link.file}:${link.line}: broken heading anchor "${link.destination}" — empty anchor.`)
				}
				if (
					Option.isSome(String.match(fragment, /^L\d+(?:-L\d+)?$/u)) ||
					Option.isNone(String.match(target, /\.m(?:d|arkdown)$/iu))
				) {
					return Option.none<string>()
				}
				const slugs = Option.getOrUndefined(yield* slugsFor(fs, knownFiles, slugCache, target))
				const anchor = String.toLowerCase(decodeComponent(fragment))
				if (Predicate.isUndefined(slugs)) {
					return Option.some(
						`${link.file}:${link.line}: broken heading anchor "${link.destination}" — "${target}" cannot be read as Markdown.`
					)
				}
				return HashSet.has(slugs, anchor)
					? Option.none<string>()
					: Option.some(
							`${link.file}:${link.line}: broken heading anchor "${link.destination}" — no heading "#${anchor}" in ${target}.`
						)
			}),
			{concurrency: 1}
		),
		Effect.map(Array.getSomes)
	)
	return [...duplicates, ...links]
})

export const checkAgentText = Effect.gen(function* () {
	const files = pipe(
		yield* (yield* ChildProcessSpawner.ChildProcessSpawner).string(
			ChildProcess.make(
				'git',
				['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...AGENT_TEXT_PATHS],
				{forceKillAfter: '5 seconds'}
			)
		),
		String.split('\0'),
		Array.filter(String.isNonEmpty)
	)
	const findings = yield* agentTextFindings(files)
	if (Array.isArrayNonEmpty(findings)) return yield* Effect.fail(Array.join(findings, '\n'))
})
