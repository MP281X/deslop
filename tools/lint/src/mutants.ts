import {
	Array,
	Config,
	Effect,
	FileSystem,
	Function,
	Number,
	Option,
	Path,
	Record,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'

// Stryker runs from its own install: its Babel 8 would otherwise resolve as the peer of every package's React Native.
const INSTALL = 'node_modules/.cache/stryker'
// A survivor of these is log, span or error text, or an options bag, which tests leave unasserted by design.
const EXCLUDED = ['ArrayDeclaration', 'BlockStatement', 'ObjectLiteral', 'StringLiteral']

type Report = typeof Report.Type
const Report = Schema.fromJsonString(
	Schema.Struct({
		files: Schema.Record(
			Schema.String,
			Schema.Struct({
				mutants: Schema.Array(
					Schema.Struct({
						location: Schema.Struct({start: Schema.Struct({line: Schema.Int})}),
						mutatorName: Schema.String,
						replacement: Schema.OptionFromOptional(Schema.String),
						status: Schema.Literals([
							'CompileError',
							'Ignored',
							'Killed',
							'NoCoverage',
							'Pending',
							'RuntimeError',
							'Survived',
							'Timeout'
						])
					})
				)
			})
		)
	})
)

const runPackage = Effect.fnUntraced(function* (directory: string, mutate: readonly string[]) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
	const install = path.resolve(INSTALL)
	const name = String.replaceAll(directory, '/', '-')
	const report = path.join(install, `${name}.report.json`)
	const config = path.join(install, `${name}.config.json`)
	yield* fs.remove(report, {force: true})
	yield* fs.writeFileString(
		config,
		yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))({
			// A change no test imports runs no test; Stryker then exits cleanly without a report.
			allowEmpty: true,
			coverageAnalysis: 'perTest',
			// Vitest compiles without type checks, so Stryker need not mark every source file `@ts-nocheck` in place.
			disableTypeChecks: false,
			// A module-level mutant would rerun the package's whole suite; a CLI entry point is all module level.
			ignoreStatic: true,
			inPlace: true,
			jsonReporter: {fileName: report},
			mutate,
			mutator: {excludedMutations: EXCLUDED},
			reporters: ['json', 'progress'],
			testRunner: 'vitest',
			vitest: {configFile: '../../vite.config.ts'}
		})
	)
	const code = yield* spawner.exitCode(
		ChildProcess.make(
			'node',
			[path.join(install, 'node_modules/@stryker-mutator/core/bin/stryker.js'), 'run', config],
			{cwd: directory, forceKillAfter: '5 seconds', stderr: 'inherit', stdout: 'inherit'}
		)
	)
	// Stryker leaves its Vitest setup files beside the package's manifest.
	yield* pipe(
		yield* fs.readDirectory(directory),
		Array.filter(file => Option.isSome(String.match(file, /^stryker-setup-\d+\.js$/u))),
		Effect.forEach(file => fs.remove(path.join(directory, file)), {concurrency: 1})
	)
	if (code !== 0) return yield* Effect.fail(`Stryker exited with ${code} in ${directory}`)
	if (!(yield* fs.exists(report))) return []
	return Array.flatMap(
		Record.toEntries((yield* Schema.decodeEffect(Report)(yield* fs.readFileString(report))).files),
		entry =>
			pipe(
				entry[1].mutants,
				Array.filter(mutant => mutant.status === 'Survived'),
				Array.map(
					mutant =>
						`${directory}/${entry[0]}:${mutant.location.start.line} ${mutant.mutatorName} → ${Option.getOrElse(mutant.replacement, Function.constant(''))}`
				)
			)
	)
})

// Mutates the lines this branch adds or changes in tested packages, and fails on every change their tests still pass.
export const checkMutants = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
	// A stacked pull request diffs against the layer it merges into, so each layer mutates only its own lines.
	const base = `origin/${yield* Config.withDefault(Config.String('GITHUB_BASE_REF'), 'main')}`
	// Each changed source file's added line ranges, as Stryker's `file:start-end`, grouped by the package that tests it.
	const changed = pipe(
		yield* Effect.scoped(
			Effect.gen(function* () {
				const git = yield* ChildProcess.make('git', ['diff', '-U0', '--no-color', `${base}...HEAD`], {
					forceKillAfter: '5 seconds',
					stderr: 'inherit',
					stdout: 'pipe'
				})
				const result = yield* Effect.all(
					{code: git.exitCode, text: Stream.mkString(Stream.decodeText(git.stdout))},
					{concurrency: 'unbounded'}
				)
				if (result.code !== 0) return yield* Effect.fail(`git diff against ${base} exited with ${result.code}`)
				return result.text
			})
		),
		String.split(/^\+\+\+ b\//mu),
		Array.drop(1),
		Array.flatMap(section =>
			pipe(
				// Git ends a header whose path holds a space with a tab.
				Array.headNonEmpty(String.split(section, /[\t\n]/u)),
				String.match(/^(?<package>(?:apps|packages|tools)\/[^/]+)\/(?<source>src\/.+(?<!\.test|\.gen|\.d)\.ts)$/u),
				Option.match({
					onNone: () => [],
					onSome: found =>
						pipe(
							Array.fromIterable(String.matchAll(section, /^@@ -\S+ \+(?<start>\d+)(?:,(?<count>\d+))? @@/gmu)),
							Array.filter(hunk => hunk.groups?.['count'] !== '0'),
							Array.map(hunk => {
								const start = Option.getOrElse(Number.parse(hunk.groups?.['start'] ?? ''), Function.constant(0))
								const count = Option.getOrElse(Number.parse(hunk.groups?.['count'] ?? '1'), Function.constant(1))
								return {
									package: found.groups?.['package'] ?? '',
									range: `${found.groups?.['source'] ?? ''}:${start}-${start + count - 1}`
								}
							})
						)
				})
			)
		),
		Array.groupBy(entry => entry.package),
		Record.map(Array.map(entry => entry.range))
	)
	const tested = yield* Effect.filter(
		Record.keys(changed),
		directory =>
			Effect.map(
				fs.readDirectory(path.join(directory, 'src'), {recursive: true}),
				Array.some(String.endsWith('.test.ts'))
			),
		{concurrency: 1}
	)
	if (Array.isArrayEmpty(tested)) return
	const code = yield* spawner.exitCode(
		ChildProcess.make(
			'npm',
			[
				'install',
				'--prefix',
				INSTALL,
				'--no-audit',
				'--no-fund',
				'@stryker-mutator/core@latest',
				'@stryker-mutator/vitest-runner@latest',
				'typescript@latest'
			],
			{forceKillAfter: '5 seconds', stderr: 'inherit', stdout: 'ignore'}
		)
	)
	if (code !== 0) return yield* Effect.fail(`npm could not install Stryker (exit ${code})`)
	const survivors = Array.flatten(
		yield* Effect.forEach(tested, directory => runPackage(directory, changed[directory] ?? []), {concurrency: 1})
	)
	if (Array.isArrayNonEmpty(survivors)) {
		return yield* Effect.fail(
			`${Array.join(survivors, '\n')}\n\nThese changes still pass every test: add or tighten a test that fails on each, or mark a change no test can tell apart with \`// Stryker disable next-line <mutator>: <why>\`.`
		)
	}
})
