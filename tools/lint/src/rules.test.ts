import {assert, describe, it} from '@effect/vitest'

import {Array, Filter, Function, Number, Option, Record, String, Struct, pipe} from 'effect'

import {RuleTester} from 'vite-plus/lint/plugins-dev'

import {LOCAL} from '#repository.ts'
import {RULES} from '#rules.ts'

// A line that ends in `// reported` is one its rule reports once, and `// reported 2` twice; it reports no other.
const MARK = / \/\/ reported(?: (?<times>\d))?$/u

// Each rule's sources, `cases/<rule>.txt`; a line `// file: <path>` starts one.
// oxlint-disable-next-line @deslop/lint/test-boundaries -- The files hold the code under test, which no TypeScript file may.
const casesByPath = import.meta.glob<string>('../cases/*.txt', {eager: true, import: 'default', query: '?raw'})

// oxlint-disable-next-line typescript/strict-void-return -- The tester ignores what the runner returns.
RuleTester.describe = describe
RuleTester.it = it

for (const entry of Record.toEntries({...RULES, ...LOCAL})) {
	const [invalid, valid] = pipe(
		`\n${casesByPath[`../cases/${entry[0]}.txt`] ?? ''}`,
		String.split('\n// file: '),
		Array.drop(1),
		Array.map((source, index) => {
			const lines = pipe(source, String.trimEnd, String.split('\n'))
			const code = Array.drop(lines, 1)
			return {
				code: pipe(code, Array.map(String.replace(MARK, '')), Array.join('\n')),
				errors: Array.flatMap(code, (line, at) =>
					pipe(
						String.match(line, MARK),
						Option.map(found => Option.getOrElse(Number.parse(found.groups?.['times'] ?? ''), Function.constant(1))),
						Option.match({
							onNone: () => [],
							onSome: times => Array.replicate({line: Number.increment(at), message: /./u}, times)
						})
					)
				),
				filename: lines[0],
				name: `${Number.increment(index)} ${lines[0]}`
			}
		}),
		Array.partition(Filter.fromPredicate(source => Array.isArrayNonEmpty(source.errors)))
	)
	assert.isNotEmpty(invalid, `cases/${entry[0]}.txt needs a // reported example`)
	new RuleTester({languageOptions: {parserOptions: {lang: 'ts'}}}).run(entry[0], entry[1], {
		invalid,
		valid: Array.map(valid, Struct.omit(['errors']))
	})
}
