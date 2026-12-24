import {
	Array,
	Effect,
	FileSystem,
	Function,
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

// The lines outside the frontmatter and code fences, the others blank so the numbers hold, and what is left open, if anything.
function proseOf(text: string) {
	const [open, lines] = pipe(
		text,
		String.split('\n'),
		Array.mapAccum(Option.isSome(String.match(text, /^[^\S\n]*---\s*?\n/u)) ? '---' : '', (fence, line, index) => {
			if (fence === '---') {
				return Tuple.make(index > 0 && Option.isSome(String.match(line, /^\s*(?:---|\.{3})\s*$/u)) ? '' : fence, '')
			}
			const mark = pipe(
				String.match(line, /^\s*(?<mark>`{3,}(?=[^`]*$)|~{3,})/u),
				Option.flatMapNullishOr(found => found.groups?.['mark']),
				Option.getOrElse(Function.constant(''))
			)
			if (String.isEmpty(fence)) return Tuple.make(mark, String.isEmpty(mark) ? line : '')
			return Tuple.make(String.startsWith(mark, fence) && String.trim(line) === mark ? '' : fence, '')
		})
	)
	return {lines, open}
}

// Reads the one form a relative link has, `[word](path#heading)`, and code in single backticks on one line; it refuses any other, so none goes unread.
const linkFindings = Effect.fnUntraced(function* (file: string, text: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const source = proseOf(text)
	const prose = Array.map(source.lines, String.replaceAll(/(?<!\\)`[^`]*[^`\\]`/gu, ' '))
	const links = yield* pipe(
		prose,
		Array.flatMap((line, index) =>
			pipe(
				String.matchAll(
					line,
					// A relative link, its path left out when it is written otherwise, or a reference definition.
					/\]\((?!\/|[a-z][a-z0-9+.-]*:)(?:(?<path>[^\s#()<>\\]*)(?:#(?<anchor>[^\s#()<>\\]+))?\))?|^\s*\[[^\]]+\]:/giu
				),
				Array.fromIterable,
				Array.map(found => ({
					anchor: found.groups?.['anchor'],
					at: `${file}:${Number.increment(index)}`,
					to: found.groups?.['path']
				}))
			)
		),
		Effect.forEach(
			Effect.fnUntraced(function* (link) {
				if (Predicate.isUndefined(link.to)) {
					return Option.some(
						`${link.at}: unreadable link — write it as [word](path#heading) or [word](https://…), without a title, spaces or ( ) in the path.`
					)
				}
				const target = String.isEmpty(link.to) ? file : path.join(path.dirname(file), link.to)
				if (String.startsWith(target, '..') || !(yield* fs.exists(target))) {
					return Option.some(`${link.at}: broken relative link "${link.to}" — the repository has no "${target}".`)
				}
				if (Predicate.isUndefined(link.anchor) || Option.isNone(String.match(target, /\.m(?:d|arkdown)$/iu))) {
					return Option.none()
				}
				// A heading of plain words or code has the anchor GitHub gives it; one with a link, a tag, an entity, `#`, `_` or `*` has none here.
				if (
					pipe(
						proseOf(yield* fs.readFileString(target)).lines,
						Array.map(String.match(/^#{1,6} (?<heading>[^#[<&_*]+)$/u)),
						Array.getSomes,
						Array.map(found =>
							pipe(
								String.trim(found.groups?.['heading'] ?? ''),
								String.toLowerCase,
								String.replaceAll(/[^\p{L}\p{N} -]/gu, ''),
								String.replaceAll(' ', '-')
							)
						),
						Array.contains(link.anchor)
					)
				) {
					return Option.none()
				}
				return Option.some(
					`${link.at}: broken heading anchor "${link.to}#${link.anchor}" — no heading in ${target} gives it; one with [, <, &, #, _ or *, or the second of two alike, can’t be linked.`
				)
			}),
			{concurrency: 1}
		),
		Effect.map(Array.getSomes)
	)
	return [
		...Array.flatMap(prose, (line, index) =>
			String.includes(line, '`')
				? [
						`${file}:${Number.increment(index)}: unreadable code — put it in single backticks on one line, or in a fenced block when it holds a backtick.`
					]
				: []
		),
		...(String.isEmpty(source.open) ? [] : [`${file}: a code fence or the frontmatter stays open.`]),
		...links
	]
})

export const agentTextFindings = Effect.fn('AgentText.agentTextFindings')(function* (files: readonly string[]) {
	const fs = yield* FileSystem.FileSystem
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
	const links = yield* Effect.forEach(entries, entry => linkFindings(entry.file, entry.text), {concurrency: 1})
	return [...duplicates, ...Array.flatten(links)]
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
