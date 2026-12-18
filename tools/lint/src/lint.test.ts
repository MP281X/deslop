import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	Effect,
	FileSystem,
	Filter,
	Function,
	HashSet,
	Number,
	Option,
	Order,
	Path,
	Predicate,
	Record,
	Request,
	RequestResolver,
	Schema,
	Stream,
	String,
	Struct,
	Tuple,
	flow,
	pipe
} from 'effect'
import type {PlatformError} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'
import type {Plugin} from 'vite-plus/lint/plugins'

import {DECLINED} from '#declined.ts'
import {effectRules} from '#effect-rules.ts'
import plugin, {lint} from '#lint.ts'
import {typescriptRules} from '#typescript-rules.ts'
import {vitestRules} from '#vitest-rules.ts'

// Escape the marker in this file. The compiler scans even string literals for directives.
const DISABLE_EFFECT = '// \u0040effect-diagnostics-next-line floatingEffect:off -- The worker owns its fiber.'

export class OxlintOutput extends Schema.Class<OxlintOutput, {readonly brand: unique symbol}>('lint/OxlintOutput')({
	diagnostics: Schema.Array(
		Schema.Struct({
			code: Schema.String,
			filename: Schema.OptionFromOptional(Schema.String),
			labels: Schema.Array(Schema.Struct({span: Schema.Struct({line: Schema.Finite})})),
			message: Schema.String,
			severity: Schema.String
		})
	)
}) {}

export type InstalledRules = typeof InstalledRules.Type
export const InstalledRules = Schema.Array(Schema.Struct({scope: Schema.String, value: Schema.String}))

export class RuleExamples extends Schema.Class<RuleExamples, {readonly brand: unique symbol}>('lint/RuleExamples')({
	accepted: Schema.NonEmptyArray(Schema.Record(Schema.String, Schema.String)),
	fixes: Schema.OptionFromOptionalKey(Schema.Array(Schema.Record(Schema.String, Schema.String))),
	rejected: Schema.OptionFromOptionalKey(Schema.Array(Schema.Record(Schema.String, Schema.String)))
}) {}

export type RuleExampleKind = typeof RuleExampleKind.Type
export const RuleExampleKind = Schema.Literals(['accepted', 'fixes', 'rejected'])

type LintServices = ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path

type LintOptions = {readonly enabled?: readonly string[]; readonly presetOnly?: boolean}

type Batch = {readonly flags: readonly string[]; readonly options: LintOptions}
type LintRequest = Request.Request<LintResult, PlatformError.PlatformError | Schema.SchemaError, LintServices> &
	Batch & {readonly input: Record<string, string>}

type LintResult = {
	readonly exitCode: ChildProcessSpawner.ExitCode
	readonly settled: boolean
	readonly sources: string[]
	readonly stderr: string
	readonly stdout: OxlintOutput
}

type Fixture = {
	readonly directory: string
	readonly entry: Request.Entry<LintRequest>
	readonly files: readonly string[]
}

type LintOutcome = Omit<LintResult, 'sources'> & {readonly fixture: Fixture}

// One child process from the repository root, read to its end.
const spawnTool = Effect.fnUntraced(function* (args: readonly string[]) {
	const path = yield* Path.Path
	return yield* Effect.scoped(
		Effect.flatMap(
			ChildProcess.make('vp', args, {
				cwd: path.resolve(import.meta.dirname, '../../..'),
				forceKillAfter: '5 seconds',
				stderr: 'pipe',
				stdout: 'pipe'
			}),
			child =>
				Effect.all(
					{
						exitCode: child.exitCode,
						stderr: Stream.mkString(Stream.decodeText(child.stderr)),
						stdout: Stream.mkString(Stream.decodeText(child.stdout))
					},
					{concurrency: 'unbounded'}
				)
		)
	)
})

const writeFixture = Effect.fnUntraced(function* (fixture: Fixture, tsconfig: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	yield* fs.makeDirectory(fixture.directory, {recursive: true})
	yield* Effect.forEach(
		Record.toEntries(fixture.entry.request.input),
		entry => {
			const file = path.join(fixture.directory, entry[0])
			return Effect.andThen(
				fs.makeDirectory(path.dirname(file), {recursive: true}),
				fs.writeFileString(file, String.replace(entry[1], /^(?<imports>(?:import[^\n]*\n)+)(?!\n)/u, '$<imports>\n'))
			)
		},
		{concurrency: 'unbounded', discard: true}
	)
	// Its own tsconfig makes each fixture its own program, so declarations in one never reach another.
	yield* fs.writeFileString(path.join(fixture.directory, 'tsconfig.json'), tsconfig)
	if (fixture.entry.request.options.presetOnly === true) {
		yield* fs.writeFileString(path.join(fixture.directory, 'package.json'), '{"type":"module"}')
	}
})

const readSources = Effect.fnUntraced(function* (fixture: Fixture) {
	const fs = yield* FileSystem.FileSystem
	// oxlint-disable-next-line @deslop/lint/test-boundaries -- the test reads back the sources a lint fix rewrote.
	return yield* Effect.forEach(fixture.files, file => fs.readFileString(file), {concurrency: 'unbounded'})
})

// One lint run over the fixtures still open, with each fixture's own diagnostics, exit code and whether a fix run left it unchanged.
const lintRun = Effect.fnUntraced(function* (
	pending: Array.NonEmptyReadonlyArray<Fixture>,
	config: Option.Option<string>
) {
	const shared = pending[0].entry.request
	const snapshots = Array.contains(shared.flags, '--fix')
		? Effect.forEach(pending, readSources, {concurrency: 'unbounded'})
		: Effect.succeed([])
	const before = yield* snapshots
	const linted = yield* spawnTool([
		'lint',
		...Array.flatMap(pending, Struct.get('files')),
		'--format=json',
		'--threads=1',
		...Option.match(config, {onNone: () => [], onSome: file => ['--config', file]}),
		...shared.flags
	])
	const after = yield* snapshots
	const stdout = yield* Schema.decodeEffect(Schema.fromJsonString(OxlintOutput))(linted.stdout)
	// Never discard an unexpected diagnostic or explain an empty failure as a clean batch.
	for (const diagnostic of stdout.diagnostics) {
		Option.map(diagnostic.filename, file =>
			assert.isTrue(
				Array.some(pending, fixture => String.startsWith(file, `${fixture.directory}/`)),
				file
			)
		)
	}
	if (linted.exitCode !== ChildProcessSpawner.ExitCode(0)) assert.isNotEmpty(stdout.diagnostics, linted.stderr)

	// Rolldown appends a plugin timing warning on a loaded host; it is not a lint diagnostic.
	const stderr = pipe(
		String.split(linted.stderr, '\n'),
		Array.takeWhile(line => !String.includes(line, '[PLUGIN_TIMINGS]')),
		Array.join('\n'),
		String.trim
	)
	return Array.map(pending, (fixture, index) => {
		const diagnostics = Array.filter(stdout.diagnostics, diagnostic =>
			Option.match(diagnostic.filename, {
				onNone: Function.constTrue,
				onSome: String.startsWith(`${fixture.directory}/`)
			})
		)
		const failed = Array.some(diagnostics, diagnostic => diagnostic.severity === 'error')
		// Oxlint exits 1 on an error diagnostic; any other failure fails every fixture of the run.
		const fixtureExit = ChildProcessSpawner.ExitCode(failed ? 1 : 0)
		return {
			exitCode: linted.exitCode === ChildProcessSpawner.ExitCode(1) ? fixtureExit : linted.exitCode,
			fixture,
			settled:
				!Array.contains(shared.flags, '--fix') ||
				Array.makeEquivalence(String.Equivalence)(before[index] ?? [], after[index] ?? []),
			stderr,
			stdout: OxlintOutput.make({diagnostics})
		}
	})
})

// A fix that edits an import and its use spans both, so overlapping fixes land on the next `fix` run; each fixture keeps the run where it settled, or its tenth.
function settle(
	pending: Array.NonEmptyReadonlyArray<Fixture>,
	config: Option.Option<string>,
	runs: number
): Effect.Effect<LintOutcome[], PlatformError.PlatformError | Schema.SchemaError, LintServices> {
	return Effect.flatMap(lintRun(pending, config), outcomes => {
		const [closed, open] = Array.partition(
			outcomes,
			Filter.fromPredicate((outcome: LintOutcome) => outcome.settled || runs === 9)
		)
		return Array.isReadonlyArrayNonEmpty(open)
			? Effect.map(settle(Array.map(open, Struct.get('fixture')), config, Number.increment(runs)), rest => [
					...closed,
					...rest
				])
			: Effect.succeed(closed)
	})
}

// Lints requests that share flags and options in one run, each fixture in a directory of its own, and answers each with its own result.
const lintFixtures = Effect.fnUntraced(function* (entries: Array.NonEmptyArray<Request.Entry<LintRequest>>) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const shared = entries[0].request
	const batch = yield* fs.makeTempDirectoryScoped({prefix: 'deslop-batch-'})
	const root = path.resolve(import.meta.dirname, '../../..')
	yield* fs.symlink(path.join(root, 'node_modules'), path.join(batch, 'node_modules'))
	const tsconfig = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))({
		extends: path.join(root, 'tools/lint/tsconfig.json')
	})
	const fixtures = Array.map(entries, (entry, index) => {
		const directory = path.join(batch, `deslop-lint-${index}`)
		return {directory, entry, files: Array.map(Record.keys(entry.request.input), name => path.join(directory, name))}
	})
	yield* Effect.forEach(fixtures, fixture => writeFixture(fixture, tsconfig), {concurrency: 'unbounded', discard: true})
	const config = path.join(batch, 'vite.config.ts')
	if (shared.options.presetOnly === true) {
		// A rule the preset declines for now still proves its examples, so a run can turn it on; one the preset configures with options keeps them.
		const enabled = Array.map(
			shared.options.enabled ?? [],
			rule => `'${rule}': Array.isArray(lint.rules['${rule}']) ? lint.rules['${rule}'] : 'error'`
		)
		yield* fs.writeFileString(
			config,
			`import {lint} from '${path.join(root, 'tools/lint/src/lint.ts')}'\nexport default {lint: {...lint, rules: {...lint.rules, ${Array.join(enabled, ', ')}}}}\n`
		)
		yield* fs.writeFileString(path.join(batch, 'package.json'), '{"type":"module"}')
	}
	const outcomes = yield* settle(fixtures, shared.options.presetOnly === true ? Option.some(config) : Option.none(), 0)
	// The repository's fix command formats after the lint fixes, so a fixed source is compared as the formatter leaves it.
	const formatted = Array.contains(shared.flags, '--fix')
		? (yield* spawnTool(['fmt', ...Array.flatMap(fixtures, Struct.get('files'))])).exitCode
		: ChildProcessSpawner.ExitCode(0)
	assert.strictEqual(formatted, ChildProcessSpawner.ExitCode(0), 'the formatter accepts the fixed sources')
	yield* Effect.forEach(
		outcomes,
		outcome =>
			Effect.flatMap(readSources(outcome.fixture), sources =>
				Request.succeed(outcome.fixture.entry, {
					exitCode: outcome.exitCode,
					settled: outcome.settled,
					sources,
					stderr: outcome.stderr,
					stdout: outcome.stdout
				})
			),
		{concurrency: 'unbounded', discard: true}
	)
})

const checkSource = Request.of<LintRequest>()
// The resolver groups simultaneous requests by value. Each fixture still has an isolated TypeScript program.
const compiler = RequestResolver.makeGrouped<LintRequest, Batch>({
	key: entry => ({flags: entry.request.flags, options: entry.request.options}),
	resolver: entries => Effect.provideContext(Effect.scoped(lintFixtures(entries)), entries[0].context)
})

function lintSource(input: Record<string, string>, flags: string[] = [], options: LintOptions = {}) {
	return Effect.request(checkSource({flags, input, options}), compiler)
}

// The lines a rule reports across the linted sources, beside the lines the first source marks `// reported`.
function reportedLines(result: {sources: string[]; stdout: OxlintOutput}, rule: string) {
	return {
		marked: pipe(
			String.split(result.sources[0] ?? '', '\n'),
			Array.map((line, index) => ({line, number: Number.increment(index)})),
			Array.filter(entry => String.includes(entry.line, '// reported')),
			Array.map(Struct.get('number'))
		),
		reported: pipe(
			result.stdout.diagnostics,
			Array.filter(diagnostic => diagnostic.code === `@deslop/lint(${rule})`),
			Array.map(diagnostic => diagnostic.labels[0]?.span.line ?? 0),
			Array.dedupe,
			Array.sort(Order.Number)
		)
	}
}

function customCodes(output: OxlintOutput) {
	const codes = HashSet.fromIterable(Array.map(Record.keys(plugin.rules), rule => `@deslop/lint(${rule})`))
	return pipe(
		output.diagnostics,
		Array.map(Struct.get('code')),
		Array.filter(code => HashSet.has(codes, code)),
		Array.sort(String.Order)
	)
}

type OxlintDiagnostic = OxlintOutput['diagnostics'][number]

// The inputs whose file a diagnostic names.
function inputsOf(names: readonly string[], diagnostic: OxlintDiagnostic) {
	return Array.filter(names, name => Option.exists(diagnostic.filename, filename => String.endsWith(filename, name)))
}

// Each diagnostic as `input:line`, in the input it names.
function locations(names: readonly string[], diagnostics: readonly OxlintDiagnostic[]) {
	return Array.map(diagnostics, diagnostic =>
		pipe(
			Array.head(inputsOf(names, diagnostic)),
			Option.map(name => `${name}:${diagnostic.labels[0]?.span.line ?? 0}`),
			Option.orElse(() => diagnostic.filename),
			Option.getOrElse(Function.constant(''))
		)
	)
}

// Each line the sources mark `// reported`, as `input:line`.
function markedLocations(names: readonly string[], sources: readonly string[]) {
	return Array.flatMap(names, (name, index) =>
		pipe(
			String.split(sources[index] ?? '', '\n'),
			Array.map((line, lineIndex) => ({line, number: Number.increment(lineIndex)})),
			Array.filter(entry => String.includes(entry.line, '// reported')),
			Array.map(entry => `${name}:${entry.number}`)
		)
	)
}

type RuleExample = {
	readonly examples: {
		readonly accepted: readonly Record<string, string>[]
		readonly fixes: readonly Record<string, string>[]
		readonly rejected: readonly Record<string, string>[]
	}
	readonly name: string
}

const ruleExample = Effect.fnUntraced(function* (entry: readonly [string, Plugin['rules'][string]]) {
	assert.property(entry[1].meta?.docs ?? {}, 'examples', entry[0])
	const cases = yield* Schema.decodeUnknownEffect(RuleExamples)(entry[1].meta?.docs?.['examples'])
	const fixes = Option.getOrElse(cases.fixes, () => [])
	const rejected = Option.getOrElse(cases.rejected, () => [])
	if (Predicate.isString(entry[1].meta?.fixable)) assert.isNotEmpty(fixes, `${entry[0]} fixes`)
	// A rule that cannot show what it rejects is not known to reject anything.
	assert.isNotEmpty([...rejected, ...fixes], `${entry[0]} rejects nothing`)
	return {examples: {accepted: cases.accepted, fixes, rejected}, name: entry[0]}
})

function exampleInputs(examples: readonly RuleExample[], kind: RuleExampleKind) {
	return Record.fromEntries(
		Array.flatMap(examples, rule =>
			Array.flatMap(rule.examples[kind], (files, index) =>
				Array.map(Record.toEntries(files), entry => Tuple.make(`${rule.name}/${kind}-${index}/${entry[0]}`, entry[1]))
			)
		)
	)
}

// What `describe` finds wrong with each example of a kind, from the diagnostics in its own fixture.
function exampleProblems(input: {
	describe: (name: string, index: number, diagnostics: readonly OxlintDiagnostic[]) => string[]
	examples: readonly RuleExample[]
	kind: Exclude<RuleExampleKind, 'accepted'>
	result: {stdout: OxlintOutput}
}) {
	return pipe(
		input.examples,
		Array.flatMap(rule =>
			Array.map(rule.examples[input.kind], (_, index) => ({
				fixture: `/${rule.name}/${input.kind}-${index}/`,
				index,
				name: rule.name
			}))
		),
		Array.flatMap(target =>
			input.describe(
				target.name,
				target.index,
				Array.filter(input.result.stdout.diagnostics, diagnostic =>
					Option.exists(diagnostic.filename, filename => String.includes(filename, target.fixture))
				)
			)
		)
	)
}

it.layer(NodeServices.layer, {concurrent: true})('deslop Oxlint plugin', testApi => {
	testApi.effect(
		'lists every rule of the enabled plugins, on or off',
		Effect.fnUntraced(function* () {
			const path = yield* Path.Path
			const output = yield* Effect.scoped(
				Effect.flatMap(
					ChildProcess.make('vp', ['lint', '--rules', '--format=json'], {
						cwd: path.resolve(import.meta.dirname, '../../..'),
						forceKillAfter: '5 seconds',
						stdout: 'pipe'
					}),
					child => Stream.mkString(Stream.decodeText(child.stdout))
				)
			)
			const installed = yield* Schema.decodeEffect(Schema.fromJsonString(InstalledRules))(output)
			const listed = HashSet.fromIterable([
				...Struct.keys(lint.rules),
				...Array.flatMap(lint.overrides ?? [], override => Struct.keys(override.rules ?? {}))
			])
			assert.deepStrictEqual(
				pipe(
					installed,
					Array.filter(rule => Array.contains(lint.plugins ?? [], rule.scope)),
					Array.map(rule => `${rule.scope}/${rule.value}`),
					Array.filter(rule => !HashSet.has(listed, rule))
				),
				[]
			)
		})
	)
	// A rule set in two places takes whichever spread comes last, so the other entry is a stale decision.
	testApi.effect(
		'sets each rule in one place',
		Effect.fnUntraced(function* () {
			yield* Effect.void
			assert.deepStrictEqual(
				pipe(
					[
						...Array.flatMap(DECLINED, Struct.get('rules')),
						...Struct.keys(effectRules),
						...Struct.keys(typescriptRules),
						...Struct.keys(vitestRules)
					],
					Array.groupBy(Function.identity),
					Record.filter(entries => entries.length > 1),
					Record.keys
				),
				[]
			)
		})
	)
	testApi.effect(
		'accepts inline styles on their element and reports spreads that set one declaration twice',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'packages/components/src/web/line.ts': `import type {Html} from 'effect/ui/html'
export type Host = Html.H<never>
declare const span: {style(value: object): {style(value: object): unknown}}
const row = {alignItems: 'center', display: 'flex'} as const
const stack = {display: 'flex', flexDirection: 'column'} as const
const tight = {...row, gap: '4px'} as const
export function chevron() { return span.style({...row, gap: '8px'}) }
export function size(width: number) { return span.style({...row, display: 'grid', '--width': \`\${width}px\`}) }
export function column() { return span.style({...row, ...stack}) } // reported
export function nested() { return span.style({...tight, ...stack}) } // reported
export function chained() { return span.style(row).style(stack) } // reported`
				}),
				'app-styles'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)
	testApi.effect(
		'reports an app view that names a class or sets a style through attrs or attr, as through class and style',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'apps/portfolio/src/cv/view.ts': `import type {WebHost} from '@deslop/components/web/page'
export function grid(h: WebHost) { return h.div.attrs({'aria-hidden': 'true', class: 'cv-grid'}) } // reported
export function tinted(h: WebHost) { return h.div.attrs({style: 'color: red'}) } // reported
export function named(h: WebHost) { return h.div.attr('class', 'cv-grid') } // reported
export function sized(h: WebHost) { return h.div.attrs({'aria-hidden': 'true', role: 'img'}).style({'--width': '4px'}) }`
				}),
				'app-styles'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)
	testApi.effect(
		'reports point sizes and one-scheme palette reads on iPhone screens, wherever they sit in a screen',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'apps/trips/src/pass/iphone.ts': `declare const Modifier: {cases: {font: {make: (value: object) => object}; frame: {make: (value: object) => object}}}
declare const iphonePalettes: Record<string, {ink: string; warning: string}>
export function leg(scheme: string) {
	return [
		Modifier.cases.font.make({textStyle: 'headline'}),
		Modifier.cases.frame.make({size: 20}),
		iphonePalettes[scheme]?.ink,
		Modifier.cases.font.make({size: 13, weight: 'semibold'}), // reported
		iphonePalettes.light?.warning, // reported
		iphonePalettes['dark']?.ink // reported
	]
}`
				}),
				'native-first'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)
	testApi.effect(
		'reports frames mixing a fixed size with flexible bounds',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'packages/components/src/native/mirror.ts': `declare const Modifier: {cases: {frame: {make: (value: object) => object}}}
export const chart = [
	Modifier.cases.frame.make({height: 42}),
	Modifier.cases.frame.make({maxWidth: Infinity, minWidth: 0}),
	Modifier.cases.frame.make({height: 42, width: 80}),
	Modifier.cases.frame.make({height: 42, maxWidth: Infinity}), // reported
	Modifier.cases.frame.make({maxHeight: Infinity, width: 12}) // reported
]`
				}),
				'fixed-or-flexible-frame'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)
	testApi.effect(
		'keeps single-use snapshots on their execution path and fixed-arity forwarders transparent',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'apps/gateway/src/github/server.ts': `import {Effect, SecureRandom} from 'effect'
declare const encode: (bytes: Uint8Array) => string
export const nonce = Effect.gen(function* () {
	const random = yield* SecureRandom.SecureRandom // reported
	return Effect.map(random.randomBytes(32), encode)
})
declare function read(): number
const total = read() // reported
export const pair = [total]
export function property(note: {id: number}) {
	const {id} = note // reported
	return id
}
export function local() {
	let count = read() // reported
	return count
}
export function fn() {
	function compute() { const n = read(); return n + n } // reported
	return compute()
}
function Line(host: Host, text: string, scheme: Scheme) { return host.text.style(nativeStyles(scheme).line).children(text) } // reported
const magnitude = (n: number) => n * n // reported
const increment = function(n: number) { return n + 1 } // reported
const walk = function descend(n: number): number { return n ? descend(n - 1) : 0 }
function recursive(n: number): number { return n ? recursive(n - 1) : 0 }
function listed(n: number) { return n * 2 }
export {listed}
export function outer(scheme: Scheme) {
	return {line: (host: Host, text: string) => Line(host, text, scheme), count: (n: number) => magnitude(increment(recursive(walk(n))))}
}
const snapshot = read()
export function captured() { return snapshot } // reported
export function later() { const saved = read(); read(); return saved }
export function guarded(ok: boolean) { const saved = read(); return ok && saved }
export function crossesGetter() { const saved = read(); return [account.name, saved] }
export function loop() { const saved = read(); while (read()) consume(saved) }
export const send = (request: number, notification?: boolean) => request + Number(notification)
export const optional = (request: number) => send(request) // reported
export const double = (n: number) => n * 2
export const forwarded = Effect.map(Effect.succeed(2), n => double(n)) // reported
export const receiver = (request: number) => account.send(request) // reported
export const opt = (n?: number) => Number(n) // reported
export const preservesOptional = (n?: number) => opt(n) // reported
export const defaults = (n = 2) => double(n) // reported
export const asynchronous = async (n: number) => double(n)
export function written() { let n = read(); n = read(); return n }
declare const view: {lazy: (fn: (h: unknown, n: number) => number, n: number) => number}
function cell(_h: unknown, n: number) { return n + 1 }
export const cached = view.lazy(cell, 2)`
				}),
				'no-pass-through-name'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)
	testApi.effect(
		'keeps the PushError wire tag and both fixed Effect callbacks, and reports a re-export even from a public components entry',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'apps/deploy/src/inventory/server.test.ts': `import {Effect, Function} from 'effect'
export const inventory = {kill: Function.constant(Effect.void), stop: () => Effect.void}`,
				'apps/gateway/src/grants/provider.ts': `import {validateAuthorizationResponseIssuer} from '@modelcontextprotocol/client'
export {validateAuthorizationResponseIssuer}`,
				'apps/opm/src/push/contract.ts': `import {Schema} from 'effect'
export class ChapterPushError extends Schema.TaggedError<ChapterPushError, {readonly brand: unique symbol}>()('PushError', {message: Schema.String}) {}`,
				'packages/components/src/web/style.ts': `import {page} from './page.ts'
export {page}`
			})
			assert.deepStrictEqual(customCodes(result.stdout), [
				'@deslop/lint(name-by-kind)',
				'@deslop/lint(no-barrel-module)',
				'@deslop/lint(no-barrel-module)'
			])
		})
	)
	testApi.effect(
		'uses values for empty Effect RPC group subclasses without removing middleware',
		Effect.fnUntraced(function* () {
			// Scope's TelemetryRpcs in #676, reduced to telemetry.watch.
			const source = `import {Rpc, RpcGroup, RpcMiddleware} from 'effect/rpc'
class RpcMember extends RpcMiddleware.Service<RpcMember>()('RpcMember') {}
export class TelemetryRpcs extends RpcGroup.make(Rpc.make('telemetry.watch')).middleware(RpcMember) {}`
			const rejected = yield* lintSource({
				'apps/portfolio/src/presence/contract.ts': source,
				'apps/scope/src/telemetry/contract.ts': source
			})
			assert.strictEqual(rejected.exitCode, ChildProcessSpawner.ExitCode(1))
			assert.deepStrictEqual(customCodes(rejected.stdout), ['@deslop/lint(feature-rpc)', '@deslop/lint(feature-rpc)'])
			const accepted = yield* lintSource({
				'apps/scope/src/telemetry/contract.ts': pipe(
					source,
					String.replace('class TelemetryRpcs extends', 'const TelemetryRpcs ='),
					String.replace(')).middleware(RpcMember) {}', ')).middleware(RpcMember)')
				)
			})
			assert.deepStrictEqual(accepted.stdout.diagnostics, [])
		})
	)
	testApi.effect(
		'puts RPC definitions in feature contracts and composes them at the app root',
		Effect.fnUntraced(function* () {
			// Portfolio originally defined presence.move in its root contracts.ts.
			const source = `import {Rpc, RpcGroup} from 'effect/rpc'
export const PresenceRpcs = RpcGroup.make(Rpc.make('presence.move'))`
			const rejected = yield* lintSource({'apps/fresh/src/contracts.ts': source})
			assert.strictEqual(rejected.exitCode, ChildProcessSpawner.ExitCode(1))
			assert.lengthOf(
				Array.filter(
					rejected.stdout.diagnostics,
					diagnostic =>
						diagnostic.code === '@deslop/lint(feature-rpc)' && String.includes(diagnostic.message, 'contract.ts')
				),
				2
			)
			const accepted = yield* lintSource({
				'apps/fresh/src/contracts.ts': `import {RpcMiddleware} from 'effect/rpc'
import {PresenceRpcs} from './presence/contract.ts'
class RpcMember extends RpcMiddleware.Service<RpcMember>()('RpcMember') {}
export const RpcContracts = PresenceRpcs.middleware(RpcMember)`,
				'apps/fresh/src/presence/contract.ts': source
			})
			assert.deepStrictEqual(accepted.stdout.diagnostics, [])
		})
	)
	testApi.effect(
		'keeps browser globals in the web host rather than the shared app model',
		Effect.fnUntraced(function* () {
			const input = 'export function readTitle() { return `Fresh — ${document.title}` }'
			const rejected = yield* lintSource({
				'apps/fresh/src/app.ts': input,
				'tools/create/app/template/src/app.ts': input
			})
			assert.strictEqual(rejected.exitCode, ChildProcessSpawner.ExitCode(1))
			assert.deepStrictEqual(Array.map(rejected.stdout.diagnostics, Struct.get('code')), [
				'eslint(no-restricted-globals)',
				'eslint(no-restricted-globals)'
			])
			const accepted = yield* lintSource({
				'apps/fresh/src/app.ts': 'export function titleFor(section: string) { return `Fresh — ${section}` }',
				'apps/fresh/src/web/main.ts': input,
				'tools/create/app/template/src/web/main.ts': input
			})
			assert.deepStrictEqual(accepted.stdout.diagnostics, [])
		})
	)
	testApi.effect(
		'keeps every RPC read failure typed',
		Effect.fnUntraced(function* () {
			// inventory.watch from #672, with the success schema reduced to the payload's name.
			const source = `import {Schema} from 'effect'
import {AsyncResult} from 'effect/reactivity'
export type InventoryRead = typeof InventoryRead.Type
export const InventoryRead = AsyncResult.Schema({error: Schema.Unknown, success: Schema.Struct({name: Schema.String})})`
			const rejected = yield* lintSource({
				'apps/deploy/src/inventory/screen.ts': source,
				'apps/gateway/src/ai-proxy/screen.ts': source
			})
			assert.strictEqual(rejected.exitCode, ChildProcessSpawner.ExitCode(1))
			assert.deepStrictEqual(customCodes(rejected.stdout), [
				'@deslop/lint(typed-rpc-read-failure)',
				'@deslop/lint(typed-rpc-read-failure)'
			])
			const accepted = yield* lintSource({
				'apps/deploy/src/inventory/screen.ts': pipe(
					source,
					String.replace(
						'export type InventoryRead',
						`class DeployError extends Schema.TaggedError<DeployError, {readonly brand: unique symbol}>()('DeployError', {message: Schema.String}) {}
export type InventoryRead`
					),
					String.replace('error: Schema.Unknown', 'error: DeployError')
				)
			})
			assert.deepStrictEqual(accepted.stdout.diagnostics, [])
		})
	)
	testApi.effect(
		'keeps the typed failure on Gateway/Admit and the text field on the error',
		Effect.fnUntraced(function* () {
			// People's Admit command, reduced to its Command declaration.
			const source = `import {Command} from 'effect/ui'
import {Schema} from 'effect'
export class Admit extends Command.Service<Admit>()('Gateway/Admit', {args: {}, error: Schema.String}) {}`
			const command = `declare module 'effect/ui' {
	export const Command: {
		Service: <Self>() => (key: string, options: {args: object; error: object}) => new () => {readonly instance: (value: Self) => Self}
	}
}`
			const rejected = yield* lintSource({
				'apps/gateway/src/people/screen.ts': source,
				'apps/gateway/src/reads.ts': source,
				'command.d.ts': command
			})
			assert.strictEqual(rejected.exitCode, ChildProcessSpawner.ExitCode(1))
			assert.deepStrictEqual(customCodes(rejected.stdout), [
				'@deslop/lint(typed-command-failure)',
				'@deslop/lint(typed-command-failure)'
			])
			const accepted = yield* lintSource({
				'apps/gateway/src/reads.ts': pipe(
					source,
					String.replace(
						'export class Admit',
						`class AuthError extends Schema.TaggedError<AuthError, {readonly brand: unique symbol}>()('AuthError', {message: Schema.String}) {}
export class Admit`
					),
					String.replace('error: Schema.String', 'error: AuthError')
				),
				'command.d.ts': command
			})
			assert.deepStrictEqual(accepted.stdout.diagnostics, [])
		})
	)
	testApi.effect(
		'pairs and exports every named schema, derived ones included, and leaves hand-written types and export lists to a person',
		Effect.fnUntraced(function* () {
			const inputs = {
				'derived.ts': Array.join(
					[
						"import {Schema, pipe} from 'effect'",
						"import {AsyncResult} from 'effect/reactivity'",
						"import {UiSchema} from 'effect/ui'",
						"import {Title} from './title.ts'",
						'export const Branded = pipe(Title, Schema.brand("Branded"))',
						'export const Short = Title.check(Schema.isMaxLength(3))',
						'export const TitleRead = AsyncResult.Schema({success: Title})',
						'export const Pane = UiSchema.TaggedEnum({Closed: {}, Open: {}})',
						'export const Encoded = Schema.toEncoded(Title)',
						'export const Described = Branded.annotate({description: "branded"})',
						'const decode = Schema.decodeUnknownSync(Title)',
						'export const sample = Title.make("sample")',
						'export const equivalent = Schema.toEquivalence(Title)',
						'export function parse(value: unknown) { return decode(value) }'
					],
					'\n'
				),
				'outside.ts': Array.join(
					[
						"import {Schema} from 'effect'",
						'type Title = typeof Title.Type',
						'export function shout(title: Title) { return `${title}!` }',
						'// The heading text.',
						'const Title = Schema.NonEmptyString',
						'export function whisper(title: typeof Title.Type) { return `${title}.` }'
					],
					'\n'
				),
				'restated.ts': Array.join(
					[
						"import {Schema} from 'effect'",
						'export interface Mode { readonly on: boolean }',
						'export const Mode = Schema.Literals(["on", "off"])',
						'const Kind = Schema.Literals(["a", "b"])',
						'export {Kind}'
					],
					'\n'
				),
				'src/notes/schema.ts': Array.join(
					[
						"import {Schema} from 'effect'",
						'type Title = typeof Title.Type',
						'const Title = Schema.NonEmptyString',
						'export function shout(title: Title) { return `${title}!` }'
					],
					'\n'
				),
				'title.ts': Array.join(
					[
						"import {Schema} from 'effect'",
						'export type Title = typeof Title.Type',
						'export const Title = Schema.NonEmptyString'
					],
					'\n'
				)
			}
			const rejected = yield* lintSource(inputs, [], {presetOnly: true})
			assert.deepStrictEqual(
				pipe(
					rejected.stdout.diagnostics,
					Array.filter(diagnostic => diagnostic.code === '@deslop/lint(schema-type-pair)'),
					Array.map(
						diagnostic =>
							`${pipe(diagnostic.filename, Option.map(String.replace(/^.*?deslop-lint-[^/]+\//u, '')), Option.getOrElse(Function.constant('?')))} ${diagnostic.message}`
					),
					Array.sort(String.Order)
				),
				Array.sort(
					[
						...Array.map(
							['Branded', 'Described', 'Encoded', 'Pane', 'Short', 'TitleRead'],
							name =>
								`derived.ts Place \`export type ${name} = typeof ${name}.Type\` immediately before this Schema, and export both.`
						),
						'outside.ts Replace the other `Title` type with `export type Title = typeof Title.Type` immediately before this Schema, and export both.',
						'restated.ts Place `export type Kind = typeof Kind.Type` immediately before this Schema, and export both.',
						'restated.ts Replace the other `Mode` type with `export type Mode = typeof Mode.Type` immediately before this Schema, and export both.',
						'src/notes/schema.ts Export both `type Title` and the `Title` Schema where they are declared.'
					],
					String.Order
				)
			)
			const fixed = yield* lintSource(inputs, ['--fix'], {presetOnly: true})
			const sources = Record.fromEntries(Array.zip(Record.keys(inputs), fixed.sources))
			assert.include(
				sources['src/notes/schema.ts'] ?? '',
				'export type Title = typeof Title.Type\nexport const Title = Schema'
			)
			// The misplaced alias moves to the Schema, behind its comment, and the file's queries read it.
			assert.strictEqual(
				sources['outside.ts'],
				Array.join(
					[
						"import {Schema} from 'effect'",
						'',
						'export function shout(title: Title) {',
						'\treturn `${title}!`',
						'}',
						'export type Title = typeof Title.Type',
						'// The heading text.',
						'export const Title = Schema.NonEmptyString',
						'export function whisper(title: Title) {',
						'\treturn `${title}.`',
						'}',
						''
					],
					'\n'
				)
			)
			assert.include(
				sources['derived.ts'] ?? '',
				'export type Described = typeof Described.Type\nexport const Described'
			)
			// A hand-written type may differ from what the Schema derives, and an export list would export the name twice.
			assert.include(sources['restated.ts'] ?? '', 'export interface Mode')
			assert.include(sources['restated.ts'] ?? '', '\nconst Kind')
			assert.deepStrictEqual(
				pipe(
					fixed.stdout.diagnostics,
					Array.filter(diagnostic => diagnostic.code === '@deslop/lint(schema-type-pair)'),
					Array.length
				),
				2
			)
		})
	)
	testApi.effect(
		'accepts a next-line disable naming one rule with its reason, rejects every other directive, and treats a comment that only starts like one as prose',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'prose.ts': Array.join(
					[
						'// oxlint-disablement of the old reader is described in the README.',
						'export function heading(value: string) { return value }',
						'// eslint-disabled sections are listed in the README.',
						'export function title(value: string) { return value }',
						'// oxlint-disable-next-line eslint/eqeqeq -- the reader compares a loosely typed value',
						'export const loose = heading("a") == "a"',
						'// oxlint-disable-next-line eslint/eqeqeq',
						'export const unexplained = heading("b") == "b"',
						'// oxlint-disable-next-line eslint/eqeqeq, eslint/no-implicit-coercion -- two rules',
						'export const paired = heading("c") == "c" && !!title("c")',
						'export const trailing = heading("d") == "d" // oxlint-disable-line eslint/eqeqeq -- the same line',
						'/* oxlint-disable-next-line eslint/eqeqeq -- a block comment */',
						'export const blocked = heading("e") == "e"',
						'// eslint-disable-next-line eslint/eqeqeq -- the ESLint spelling',
						'export const eslintSpelled = heading("f") == "f"',
						'// fallow-ignore-next-line unused-export -- the reason',
						'export const unused = 1',
						'// @ts-expect-error the reason',
						'export const wrong: number = "a"',
						DISABLE_EFFECT,
						'// oxlint-disable eslint/no-implicit-coercion -- the whole file',
						'export const coerced = !!title("g")',
						'// oxlint-disable-next-line eslint/eqeqeq -- False positive.',
						'export const generic = title("h") == "h"',
						'// oxlint-disable-next-line eslint/eqeqeq -- TODO',
						'export const placeholder = title("i") == "i"',
						'// oxlint-disable-next-line eslint/eqeqeq -- by design',
						'export const vague = title("j") == "j"',
						'// @ts-ignore',
						'export const hidden: number = "a"'
					],
					'\n'
				)
			})
			// A directive's own text cannot carry the `// reported` mark, which would read as a rule name or a reason.
			assert.deepStrictEqual(
				reportedLines(result, 'no-disable-comment').reported,
				[7, 9, 11, 12, 14, 16, 20, 21, 23, 25, 27]
			)
			assert.deepStrictEqual(
				pipe(
					result.stdout.diagnostics,
					Array.filter(diagnostic => diagnostic.code === 'typescript(ban-ts-comment)'),
					Array.map(diagnostic => diagnostic.labels[0]?.span.line ?? 0),
					Array.sort(Order.Number)
				),
				[18, 29]
			)
		})
	)
	testApi.effect(
		'keeps execution order outside sortable objects, including nested calls and already sorted keys',
		Effect.fnUntraced(function* () {
			const source = Array.join(
				[
					"import {Effect} from 'effect'",
					'',
					'declare const verify: Effect.Effect<string>',
					'declare const save: Effect.Effect<number>',
					'export const reversed = Effect.gen(function* () { return {viewer: yield* verify, entry: yield* save} }) // reported',
					'export const sorted = Effect.gen(function* () { return {entry: yield* save, viewer: yield* verify} }) // reported',
					'export const nested = Effect.gen(function* () { return send({viewer: check(yield* verify), entry: {id: yield* save}}) }) // reported',
					'export async function written() { return {viewer: await read(), entry: await write()} } // reported',
					'export const deferred = {a: Effect.gen(function* () { return yield* verify }), b: Effect.gen(function* () { return yield* save })}',
					'export const safe = Effect.gen(function* () { const viewer = yield* verify; const entry = yield* save; return {entry, viewer} })'
				],
				'\n'
			)
			const lines = reportedLines(yield* lintSource({'order.ts': source}), 'sort-keys')
			assert.deepStrictEqual(lines.reported, lines.marked)
			const fixed = yield* lintSource({'order.ts': source}, ['--fix'])
			assert.isTrue(fixed.settled)
			assert.include(fixed.sources[0] ?? '', 'viewer: yield* verify, entry: yield* save')
			assert.include(fixed.sources[0] ?? '', 'const viewer = yield* verify')
			assert.include(fixed.sources[0] ?? '', 'const entry = yield* save')
		})
	)
	testApi.effect(
		'checks per-item recovery and preserves failures when the batch discards its output',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'batch.ts': Array.join(
						[
							"import {Effect, Stream, pipe} from 'effect'",
							'',
							'declare const items: string[]',
							'declare const stream: Stream.Stream<string>',
							'declare function send(item: string): Effect.Effect<void, string>',
							'export const atomic = Effect.forEach(items, send, {concurrency: 1, discard: true})',
							"export const parallel = Effect.forEach(items, send, {concurrency: 'unbounded'}) // reported",
							"export const swallowed = pipe(items, Effect.forEach(send), Effect.ignore({log: 'Warn'})) // reported",
							'export const collected = Effect.forEach(items, item => send(item).pipe(Effect.result), {concurrency: 3})',
							'export const lost = Effect.forEach(items, item => Effect.result(send(item)), {discard: true}) // reported',
							"export const logged = Effect.forEach(items, item => Effect.ignore(send(item), {log: 'Warn'}), {concurrency: 3, discard: true})",
							'export const drained = stream.pipe(Stream.mapEffect(item => Effect.exit(send(item))), Stream.runDrain) // reported',
							'export const mapped = Stream.mapEffect(stream, send, {concurrency: 4}) // reported',
							'export const both = Effect.partition(items, send)',
							'export const inspected = Effect.andThen(Effect.partition(items, send), ([, failures]) => Effect.log(failures))',
							'export const recorded = Effect.partition(items, send).pipe(Effect.andThen(Effect.log))',
							'export const replaced = Effect.partition(items, send).pipe(Effect.andThen(Effect.void)) // reported',
							'export const ignored = Effect.ignore(Effect.partition(items, send)) // reported',
							'export const passed = Effect.gen(function* () { const [sent] = yield* Effect.partition(items, send); return sent }) // reported',
							'export function foreign(Effect: {forEach: Function}) { return Effect.forEach(items, send, {concurrency: 2}) }'
						],
						'\n'
					)
				}),
				'isolate-item-failure'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)
	testApi.effect(
		'sorts keys of object literals and types in natural order, each run between spreads and computed keys on its own',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'keys.ts': Array.join(
						[
							'declare const rest: {z: number}',
							'declare const key: string',
							'export const sorted = {a: 1, b: 2, ...rest, a2: 1, a10: 2, [key]: 3, _tag: 1, Zed: 2, zed: 3}',
							'export const ids = {run9007199254740993: 1, run9007199254740992: 2} // reported',
							'export const unsorted = {b: 1, a: 2} // reported',
							'export const afterSpread = {a: 1, ...rest, c: 1, b: 2} // reported',
							"export const literal = {'b-c': 1, 'b_c': 2} // reported",
							'export type Shape = {zebra: number; apple: string} // reported',
							'export type Indexed = {b: number; [name: string]: number; a: number}',
							'export type Methods = {read(): number; get(): number} // reported',
							'export interface Extra {b: number; a: number} // reported',
							"export const ranges = [['24h', 1], ['10m', 2]]"
						],
						'\n'
					)
				}),
				'sort-keys'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
			const fixed = yield* lintSource(
				{
					'keys.ts': Array.join(
						[
							'declare const rest: {z: number}',
							'export type Range = {zebra: number; apple: string;}',
							'export const range = {',
							'\tstart: 1,',
							'',
							'\t// The label reads in the range picker.',
							"\tlabel: 'week',",
							'\tend: {y: 1, x: 2},',
							'\t...rest,',
							'\tb: 1,',
							'\ta: 2',
							'}'
						],
						'\n'
					)
				},
				['--fix']
			)
			assert.isTrue(fixed.settled)
			assert.deepStrictEqual(
				Array.filter(fixed.stdout.diagnostics, diagnostic => diagnostic.code === '@deslop/lint(sort-keys)'),
				[]
			)
			assert.include(fixed.sources[0] ?? '', 'export type Range = {apple: string; zebra: number}')
			assert.include(
				fixed.sources[0] ?? '',
				"\tend: {x: 2, y: 1},\n\t// The label reads in the range picker.\n\tlabel: 'week',\n\tstart: 1,\n\t...rest,\n\ta: 2,\n\tb: 1\n"
			)
			const ordered = yield* lintSource(
				{
					'ordered.ts': `import {Effect} from 'effect'
declare const send: Effect.Effect<number>
declare function record(): number
export const sample = Effect.gen(function* () {
 return {status: yield* send, at: record()} // reported
})`
				},
				['--fix']
			)
			assert.include(ordered.sources[0] ?? '', '{status: yield* send, at: record()}')
			const unsafe = reportedLines(ordered, 'sort-keys')
			assert.deepStrictEqual(unsafe.reported, unsafe.marked)
		})
	)
	testApi.effect(
		'reports every rule on its own failing example and keeps every accepted example and automatic fix clean under the whole preset at a fixed point',
		Effect.fnUntraced(function* () {
			const examples = yield* Effect.forEach(Record.toEntries(plugin.rules), ruleExample, {concurrency: 'unbounded'})
			const custom = Array.map(examples, rule => `@deslop/lint/${rule.name}`)
			assert.deepStrictEqual(
				exampleProblems({
					describe: (name, index, diagnostics) =>
						pipe(diagnostics, Array.map(Struct.get('code')), Array.contains(`@deslop/lint(${name})`))
							? []
							: [`${name} does not report its rejected example ${index}`],
					examples,
					kind: 'rejected',
					result: yield* lintSource(exampleInputs(examples, 'rejected'), [], {enabled: custom, presetOnly: true})
				}),
				[]
			)
			const accepted = yield* lintSource(exampleInputs(examples, 'accepted'), [], {enabled: custom, presetOnly: true})
			assert.deepStrictEqual(accepted.stdout.diagnostics, [])
			assert.strictEqual(accepted.exitCode, ChildProcessSpawner.ExitCode(0))
			const before = yield* lintSource(exampleInputs(examples, 'fixes'), [], {presetOnly: true})
			assert.isNotEmpty(before.stdout.diagnostics)
			assert.deepStrictEqual(
				exampleProblems({
					// A native rule may report the shape a custom fix settles; another custom rule, an Effect rule or a type error may not.
					describe: (name, index, diagnostics) => {
						const codes = pipe(
							diagnostics,
							Array.map(Struct.get('code')),
							Array.filter(flow(String.match(/^(?:@deslop\/lint|effecttsgo)\(|^typescript\(TS\d+\)$/u), Option.isSome)),
							Array.dedupe
						)
						if (Array.join(codes, ', ') === `@deslop/lint(${name})`) return []
						return [`${name} fix ${index} has other owners: ${Array.join(codes, ', ')}`]
					},
					examples,
					kind: 'fixes',
					result: before
				}),
				[]
			)
			const fixed = yield* lintSource(exampleInputs(examples, 'fixes'), ['--fix'], {presetOnly: true})
			assert.isTrue(fixed.settled)
			assert.deepStrictEqual(fixed.stdout.diagnostics, [])
			const settled = yield* lintSource(
				Record.fromEntries(Array.zip(Record.keys(exampleInputs(examples, 'fixes')), fixed.sources)),
				['--fix'],
				{presetOnly: true}
			)
			assert.deepStrictEqual(settled.stdout.diagnostics, [])
			assert.deepStrictEqual(settled.sources, fixed.sources)
			assert.isTrue(settled.settled)
			assert.strictEqual(settled.exitCode, ChildProcessSpawner.ExitCode(0))
		})
	)
	testApi.effect(
		'traces statically owned service methods without tracing callback properties',
		Effect.fnUntraced(function* () {
			const source = [
				"import {Context, Effect, pipe} from 'effect'",
				'',
				'class Notes extends Context.Service<Notes>()("Notes", {make: Effect.gen(function* () {',
				'const reader = {read: Effect.fnUntraced(function* () { return 1 })}',
				'function nested() { return {read: Effect.fnUntraced(function* () { return 1 })} }',
				'const unrelated = Other.of({read: Effect.fnUntraced(function* () { return 1 })})',
				'const find = Effect.fnUntraced(function* () { return 3 })',
				'return {alias: find, read: Effect.fnUntraced(function* () { return 1 }), write: Effect.fn("Notes.write")(function* () { return 2 })} // reported',
				'})}) {}',
				'function unrelated() { return {read: Effect.fnUntraced(function* () { return 1 })} }',
				'class Sessions extends Context.Service<Sessions>()("Sessions") {',
				'static layer = Effect.gen(function* () { return Sessions.of({',
				'read: Effect.fnUntraced(function* () { return 1 }), // reported',
				'write: Effect.fn(function* () { return 2 }), // reported',
				'arrow: () => Effect.succeed(3), // reported',
				'block: () => { return Effect.sync(() => 4) }, // reported',
				'pipeline: () => pipe(Effect.succeed(1), Effect.map(value => value + 1)), // reported',
				'fromOption: value => Effect.fromOption(value), // reported',
				'timeout: effect => pipe(effect, Effect.timeout("1 second")), // reported',
				'orDie: effect => pipe(effect, Effect.orDie), // reported',
				'wrongFn: Effect.fn("Other.x")(function* () { return 1 }), // reported',
				'wrongSpan: () => Effect.withSpan(Effect.succeed(1), "Other.x"), // reported',
				'wrongPipe: () => pipe(Effect.succeed(1), Effect.withSpan("Other.x")), // reported',
				'named: Effect.fn("Sessions.named")(function* () { return 5 }),',
				'spanned: () => Effect.withSpan(Effect.succeed(6), "Sessions.spanned"), // reported',
				'tracedPipe: () => pipe(Effect.succeed(1), Effect.withSpan("Sessions.tracedPipe")), // reported',
				'plain: () => 7,',
				'predicate: value => Effect.isEffect(value),',
				'runner: value => Effect.runSync(value),',
				'predicatePipe: value => pipe(value, Effect.isEffect),',
				'runnerPipe: value => pipe(value, Effect.runSync),',
				'opaque: value => helper(value),',
				'tick: () => Effect.succeed(1) // reported',
				'}) })',
				'}',
				'class Apps extends Context.Service<Apps>()("Apps", {make: pipe(Effect.gen(function* () {',
				'const scoped = Apps.of({read: () => Effect.succeed(1)}) // reported',
				'const traced = Apps.of({read: Effect.fn("Apps.read")(() => Effect.succeed(1))})',
				'function nested() { return {read: () => Effect.succeed(1)} }',
				'return {read: Effect.fn(function* () { return 1 })} // reported',
				'}), Effect.map(value => value))}) {}',
				'class People extends Context.Service<People>()("People") {',
				'static layer = Effect.gen(function* () { return People.of({',
				'read: Effect.fn("People.read")(() => Effect.succeed(1)),',
				'write: () => Effect.sync(() => 2) // reported',
				'}) })',
				'}',
				'const outside = Effect.gen(function* () { return {read: () => Effect.succeed(1)} })',
				'class External extends Context.Service<External>()("External", {make: outside}) {}',
				'class Opaque extends Context.Service<Opaque>()("Opaque", {make: wrap(() => ({read: () => Effect.succeed(1)}))}) {}'
			]
			const result = yield* lintSource({'services/notes/service.ts': Array.join(source, '\n')})
			assert.deepStrictEqual(
				pipe(
					reportedLines(result, 'service-method-span').reported,
					Array.appendAll(reportedLines(result, 'name-by-kind').reported),
					Array.appendAll(
						pipe(
							result.stdout.diagnostics,
							Array.filter(diagnostic => diagnostic.code === 'effecttsgo(effect-fn-opportunity)'),
							Array.map(diagnostic => diagnostic.labels[0]?.span.line ?? 0)
						)
					),
					Array.dedupe,
					Array.sort(Order.Number)
				),
				reportedLines(result, 'service-method-span').marked
			)
			const fixed = yield* lintSource({'services/notes/service.ts': Array.join(source, '\n')}, ['--fix'])
			assert.include(fixed.sources[0] ?? '', "Effect.fn('Notes.read')")
			assert.include(fixed.sources[0] ?? '', "Effect.fn('Notes.alias')")
			assert.include(fixed.sources[0] ?? '', "Effect.fn('Sessions.write')")
			assert.include(fixed.sources[0] ?? '', 'arrow: () => Effect.succeed(3)')
			assert.include(fixed.sources[0] ?? '', "Effect.fn('Apps.read')")
			assert.include(fixed.sources[0] ?? '', "Effect.fn('Sessions.wrongFn')")
			assert.include(fixed.sources[0] ?? '', "'Sessions.wrongSpan'")
			assert.include(fixed.sources[0] ?? '', "'Sessions.wrongPipe'")
			assert.deepStrictEqual(reportedLines(fixed, 'service-method-span').reported, [])
		})
	)
	testApi.effect(
		"reports an MCP view's own script and style, accepts the view drawn by its tool's _view, and leaves both unchanged under a second fix",
		Effect.fnUntraced(function* () {
			const declaration = `declare module '@deslop/runtime/server/mcp-app' {
	export function layerMcpView(options: object): object
}`
			const old = Array.join(
				[
					"import {layerMcpView} from '@deslop/runtime/server/mcp-app'",
					'export const keysResource = layerMcpView({',
					"	name: 'AI keys',",
					"	script: 'function render(result) { return result }', // reported",
					"	style: '#out .ai-key{min-height:32px}', // reported",
					"	tool: 'list_ai_keys',",
					"	uri: 'ui://gateway/ai-keys'",
					'})'
				],
				'\n'
			)
			const replacement = Array.join(
				[
					"import {layerMcpView} from '@deslop/runtime/server/mcp-app'",
					"export const keysResource = layerMcpView({name: 'AI keys', tool: 'list_ai_keys', uri: 'ui://gateway/ai-keys'})"
				],
				'\n'
			)
			const name = 'apps/gateway/src/ai-proxy/mcp-app.ts'
			const lines = reportedLines(yield* lintSource({[name]: old, 'mcp-app.d.ts': declaration}), 'mcp-view-primitives')
			assert.isNotEmpty(lines.reported)
			assert.deepStrictEqual(lines.reported, lines.marked)
			const after = yield* lintSource({[name]: replacement, 'mcp-app.d.ts': declaration})
			assert.deepStrictEqual(reportedLines(after, 'mcp-view-primitives').reported, [])
			// Deleting the script would leave a view that calls a missing _view, so the rule has no fix: a fix run keeps the old form failing, and a second changes nothing.
			for (const source of [old, replacement]) {
				const first = yield* lintSource({[name]: source, 'mcp-app.d.ts': declaration}, ['--fix'])
				const second = yield* lintSource({[name]: first.sources[0] ?? '', 'mcp-app.d.ts': declaration}, ['--fix'])
				assert.deepStrictEqual(second.sources, first.sources)
				assert.deepStrictEqual(
					reportedLines(second, 'mcp-view-primitives').reported,
					reportedLines(first, 'mcp-view-primitives').reported
				)
			}
		})
	)
	testApi.effect(
		"reports an mcp-app.ts that draws its own rows, accepts one that only chooses the page's region, and leaves both unchanged under a second fix",
		Effect.fnUntraced(function* () {
			const declarations = {
				'mcp-app.d.ts': `declare module '@deslop/runtime/server/mcp-app' {
	export type AppUri = \`ui://\${string}\`
	export function layerMcpView(options: object): object
}
declare module '@deslop/components/web/table' {
	export function Cell(h: object, column: object): {readonly children: (...nodes: readonly unknown[]) => object}
	export function Table(h: object, options: object): object
	export function TableRow(h: object, options: object): {readonly children: (...nodes: readonly unknown[]) => object}
}
declare module '@deslop/components/web/controls' {
	export function Button(h: object): {readonly attr: (name: string, value: string) => object}
}
declare module '@deslop/components/web/page' {
	export type WebHost = object
}`,
				'web.d.ts': `declare module '#home/web.ts' {
	export function peopleTable(h: object, people: readonly {readonly id: string; readonly name: string}[]): object
}`
			}
			const old = Array.join(
				[
					"import {Array} from 'effect'",
					"import {Button} from '@deslop/components/web/controls' // reported",
					"import {Cell, Table, TableRow} from '@deslop/components/web/table' // reported",
					"import type {WebHost} from '@deslop/components/web/page'",
					"import {layerMcpView} from '@deslop/runtime/server/mcp-app'",
					"import type {AppUri} from '@deslop/runtime/server/mcp-app'",
					"export const PEOPLE: AppUri = 'ui://gateway/people'",
					'export function peopleView(h: WebHost, people: readonly {readonly id: string; readonly name: string}[]) {',
					'	return Table(h, {',
					'		columns: [],',
					"		key: 'people', // reported",
					"		label: 'People', // reported",
					'		rows: Array.map(people, person =>',
					'			TableRow(h, {key: person.id}).children( // reported',
					'				Cell(h, {}).children(person.name), // reported',
					"				Button(h).attr('data-call', 'admit_person') // reported",
					'			)',
					'		)',
					'	})',
					'}',
					"export const peopleResource = layerMcpView({name: 'People', tool: 'list_people', uri: PEOPLE})"
				],
				'\n'
			)
			const replacement = Array.join(
				[
					"import type {WebHost} from '@deslop/components/web/page'",
					"import {layerMcpView} from '@deslop/runtime/server/mcp-app'",
					"import type {AppUri} from '@deslop/runtime/server/mcp-app'",
					"import {peopleTable} from '#home/web.ts'",
					"export const PEOPLE: AppUri = 'ui://gateway/people'",
					'export function peopleView(h: WebHost, people: readonly {readonly id: string; readonly name: string}[]) {',
					'	return peopleTable(h, people)',
					'}',
					"export const peopleResource = layerMcpView({name: 'People', tool: 'list_people', uri: PEOPLE})"
				],
				'\n'
			)
			const name = 'apps/gateway/src/people/mcp-app.ts'
			const lines = reportedLines(yield* lintSource({[name]: old, ...declarations}), 'mcp-view-region')
			assert.isNotEmpty(lines.reported)
			assert.deepStrictEqual(lines.reported, lines.marked)
			const after = yield* lintSource({[name]: replacement, ...declarations})
			assert.deepStrictEqual(reportedLines(after, 'mcp-view-region').reported, [])
			// Which page region replaces the rows is the author's choice, so the rule has no fix: a fix run keeps the old form failing, and a second changes nothing.
			for (const source of [old, replacement]) {
				const first = yield* lintSource({[name]: source, ...declarations}, ['--fix'])
				const second = yield* lintSource({[name]: first.sources[0] ?? '', ...declarations}, ['--fix'])
				const settled = yield* lintSource({[name]: first.sources[0] ?? '', ...declarations})
				assert.deepStrictEqual(second.sources, first.sources)
				assert.deepStrictEqual(
					reportedLines(second, 'mcp-view-region').reported,
					reportedLines(settled, 'mcp-view-region').reported
				)
				assert.strictEqual(
					Array.isReadonlyArrayEmpty(reportedLines(settled, 'mcp-view-region').reported),
					source === replacement
				)
			}
		})
	)
	testApi.effect(
		"reports an app view's own elements, accepts the primitives that replace them, and leaves both unchanged under a second fix",
		Effect.fnUntraced(function* () {
			const declarations = {
				'components.d.ts': `declare module '@deslop/components/web/page' {
	export type WebHost = {
		readonly div: {readonly children: (...nodes: readonly unknown[]) => object}
		readonly id: (name: string) => string
		readonly p: {readonly children: (text: string) => object}
	}
}
declare module '@deslop/components/web/shell' {
	export function Screen(h: object): {readonly children: (...nodes: readonly unknown[]) => object}
	export function Shell(h: object, options: object): object
}
declare module '@deslop/components/web/feedback' {
	export function Dialog(h: object, options: object): object
}`
			}
			const old = Array.join(
				[
					"import {Dialog} from '@deslop/components/web/feedback'",
					"import type {WebHost} from '@deslop/components/web/page'",
					"import {Shell} from '@deslop/components/web/shell'",
					'',
					'export function page(h: WebHost, note: string) {',
					'	const body = h.p.children(note) // reported',
					"	return h.div.children(Shell(h, {app: 'trips'}), Dialog(h, {body, label: 'Failed'})) // reported",
					'}',
					''
				],
				'\n'
			)
			const replacement = Array.join(
				[
					"import {Dialog} from '@deslop/components/web/feedback'",
					"import type {WebHost} from '@deslop/components/web/page'",
					"import {Screen, Shell} from '@deslop/components/web/shell'",
					'',
					'export function page(h: WebHost, note: string) {',
					"	return Screen(h).children(Shell(h, {app: 'trips'}), Dialog(h, {label: 'Failed', text: note}))",
					'}',
					''
				],
				'\n'
			)
			const name = 'apps/trips/src/workspace/web.ts'
			const lines = reportedLines(yield* lintSource({[name]: old, ...declarations}), 'components-first')
			assert.isNotEmpty(lines.reported)
			assert.deepStrictEqual(lines.reported, lines.marked)
			const after = yield* lintSource({[name]: replacement, ...declarations})
			assert.deepStrictEqual(reportedLines(after, 'components-first').reported, [])
			// Which primitive replaces an element depends on what it means, so the rule has no fix: a fix run keeps the old form failing, and a second changes nothing.
			for (const source of [old, replacement]) {
				const first = yield* lintSource({[name]: source, ...declarations}, ['--fix'])
				const second = yield* lintSource({[name]: first.sources[0] ?? '', ...declarations}, ['--fix'])
				assert.strictEqual(first.sources[0], source)
				assert.deepStrictEqual(second.sources, first.sources)
				assert.deepStrictEqual(
					reportedLines(second, 'components-first').reported,
					reportedLines(first, 'components-first').reported
				)
			}
		})
	)
	testApi.effect(
		'fixes shorthand service arrows into properties and converges on the second fix',
		Effect.fnUntraced(function* () {
			const name = 'services/svc/service.ts'
			const source = Array.join(
				[
					"import {Context, Effect} from 'effect'",
					'class Svc extends Context.Service<Svc>()("Svc") {',
					'static layer = Effect.gen(function* () {',
					'const read = () => Effect.succeed(1)',
					'return Svc.of({read}) // reported',
					'})',
					'}'
				],
				'\n'
			)
			const before = yield* lintSource({[name]: source})
			assert.deepStrictEqual(
				reportedLines(before, 'service-method-span').reported,
				reportedLines(before, 'service-method-span').marked
			)
			const first = yield* lintSource({[name]: source}, ['--fix'])
			assert.include(first.sources[0] ?? '', "read: Effect.fn('Svc.read')(read)")
			assert.deepStrictEqual(reportedLines(first, 'service-method-span').reported, [])
			const second = yield* lintSource({[name]: first.sources[0] ?? ''}, ['--fix'])
			assert.deepStrictEqual(second.sources, first.sources)
			assert.deepStrictEqual(customCodes(second.stdout), customCodes(first.stdout))
		})
	)
	testApi.effect(
		'reports a mismatched aliased span without renaming its shared function',
		Effect.fnUntraced(function* () {
			const name = 'services/svc/service.ts'
			const fixed = yield* lintSource(
				{
					[name]: Array.join(
						[
							"import {Context, Effect} from 'effect'",
							'const shared = Effect.fn("Other.read")(() => Effect.succeed(1))',
							'class Svc extends Context.Service<Svc>()("Svc") {',
							'static layer = Effect.gen(function* () { return Svc.of({read: shared}) })',
							'}'
						],
						'\n'
					)
				},
				['--fix']
			)
			assert.include(fixed.sources[0] ?? '', "Effect.fn('Other.read')")
			assert.lengthOf(
				Array.filter(fixed.stdout.diagnostics, diagnostic => diagnostic.code === '@deslop/lint(name-by-kind)'),
				1
			)
			assert.deepStrictEqual((yield* lintSource({[name]: fixed.sources[0] ?? ''}, ['--fix'])).sources, fixed.sources)
		})
	)
	testApi.effect(
		'traces exported Effect functions by module and name, and leaves local helpers untraced',
		Effect.fnUntraced(function* () {
			const name = 'packages/runtime/src/server/launchd.ts'
			const source = Array.join(
				[
					"import {Effect} from 'effect'",
					'export const install = Effect.fnUntraced(function* (id: string) { yield* Effect.logDebug(id); return id }) // reported',
					"export const named = Effect.fn('Launchd.named')(function* (id: string) { yield* Effect.logDebug(id); return id })",
					'export const bare = Effect.fn(function* (id: string) { yield* Effect.logDebug(id); return id }) // reported',
					"const helper = Effect.fn('Launchd.helper')(function* (id: string) { yield* Effect.logDebug(id); return id }) // reported",
					"const plain = Effect.fn('Launchd.plain')((id: string) => Effect.succeed(id)) // reported",
					'const quiet = Effect.fnUntraced(function* (id: string) { yield* Effect.logDebug(id); return id })',
					'const later = Effect.fnUntraced(function* (id: string) { yield* Effect.logDebug(id); return id }) // reported',
					'export function status(id: string) { // reported',
					"\tif (id === '') return Effect.fail('empty')",
					'\treturn Effect.succeed(id)',
					'}',
					'export function mapper(message: string) { return Effect.mapError(() => message) }',
					'export const helpers = [helper, plain, quiet]',
					'export {later}'
				],
				'\n'
			)
			const before = yield* lintSource({[name]: source})
			assert.deepStrictEqual(
				reportedLines(before, 'service-method-span').reported,
				reportedLines(before, 'service-method-span').marked
			)
			const fixed = yield* lintSource(
				{
					'apps/stash/src/notes/server.ts':
						"import {Effect} from 'effect'\nexport const capture = Effect.fnUntraced(function* (id: string) { yield* Effect.logDebug(id); return id })",
					[name]: source
				},
				['--fix']
			)
			const text = fixed.sources[1] ?? ''
			assert.include(text, "export const install = Effect.fn('Launchd.install')(function* (id: string)")
			assert.include(text, "export const bare = Effect.fn('Launchd.bare')(function* (id: string)")
			assert.include(text, 'const helper = Effect.fnUntraced(function* (id: string)')
			assert.include(text, "const plain = Effect.fn('Launchd.plain')")
			assert.include(text, "const later = Effect.fn('Launchd.later')(function* (id: string)")
			assert.include(text, 'export function status(id: string) {')
			assert.include(fixed.sources[0] ?? '', "Effect.fn('Notes.capture')")
			assert.deepStrictEqual(
				pipe(
					fixed.stdout.diagnostics,
					Array.filter(diagnostic => diagnostic.code === '@deslop/lint(service-method-span)'),
					Array.map(Struct.get('message'))
				),
				[
					'Write this local helper as a plain function returning its Effect; only exported functions and service methods carry spans.',
					"Trace this exported function with Effect.fn('Launchd.status')."
				]
			)
			assert.deepStrictEqual(
				(yield* lintSource({'apps/stash/src/notes/server.ts': fixed.sources[0] ?? '', [name]: text}, ['--fix']))
					.sources,
				fixed.sources
			)
		})
	)
	testApi.effect(
		'inlines a body of one call, constructor, field read or name at every caller',
		Effect.fnUntraced(function* () {
			const files = {
				'tools/sample/src/inline.ts': Array.join(
					[
						"import type {Point} from './point.ts'",
						'',
						"import {Array, Number, pipe} from 'effect'",
						'',
						'declare class Box {',
						'\tconstructor(value: number)',
						'}',
						'declare const registry: {get: (key: string) => number; size: number}',
						'// Reads one key.',
						'function lookup(key: string) { return registry.get(key) } // reported',
						'function boxOf(value: number) { return new Box(value) } // reported',
						'function sizeOf() { return registry.size } // reported',
						'function same() { return registry } // reported',
						'function xOf(point: Point) { return point.x } // reported',
						'function double(value: number) { return Number.multiply(value, 2) } // reported',
						'export function titleOf(note: {title: string}) { return note.title } // reported',
						'function total(values: readonly number[]) { return Array.map(values, value => value * 2) }',
						'function latest(values: readonly number[]) { return pipe(values, Array.dedupe, Array.reverse) }',
						'export function use(values: readonly number[], first: {x: number}, second: {x: number}) {',
						"\treturn [lookup('a'), lookup(`b${values.length}`), boxOf(values.length), sizeOf(), same(), xOf(first) + xOf(second), Array.map(values, double), total(values), total(values), latest(values), latest(values)]",
						'}'
					],
					'\n'
				),
				'tools/sample/src/point.ts': 'export type Point = {readonly x: number}'
			}
			const lines = reportedLines(yield* lintSource(files), 'no-pass-through-name')
			assert.deepStrictEqual(lines.reported, lines.marked)
			const fixed = yield* lintSource(files, ['--fix'])
			const text = fixed.sources[0] ?? ''
			assert.include(
				text,
				"\t\tregistry.get('a'),\n\t\tregistry.get(`b${values.length}`),\n\t\tboxOf(values.length),\n\t\tsizeOf(),\n\t\tsame(),\n\t\tfirst.x + second.x,\n\t\tArray.map(values, double),"
			)
			assert.include(text, "import {Array, Number, pipe} from 'effect'\n\ndeclare class Box")
			assert.include(text, 'declare const registry: {get: (key: string) => number; size: number}\nfunction boxOf(')
			assert.include(text, 'function double(value: number)')
			assert.include(text, 'export function titleOf(note: {title: string}) {\n\treturn note.title\n}')
			assert.deepStrictEqual(Array.length(reportedLines(fixed, 'no-pass-through-name').reported), 5)
			assert.deepStrictEqual(
				(yield* lintSource({'tools/sample/src/inline.ts': text, 'tools/sample/src/point.ts': fixed.sources[1] ?? ''}, [
					'--fix'
				])).sources,
				fixed.sources
			)
		})
	)
	testApi.effect(
		'rejects a positional boolean parameter, optional or defaulted, and accepts an options key, an inline callback or a union with data',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'choices.ts': Array.join(
						[
							"import {Array, Effect, Schema} from 'effect'",
							'',
							'export type Mode = typeof Mode.Type',
							"export const Mode = Schema.Literals(['on', 'off'])",
							'export function typed(count: number, flag: boolean) { return [count, flag] } // reported',
							'export function optional(count: number, flag?: boolean) { return [count, flag] } // reported',
							'export function defaulted(count: number, flag = false) { return [count, flag] } // reported',
							'export function absent(count: number, flag: boolean | undefined) { return [count, flag] } // reported',
							'export const literal = (count: number, flag: true) => [count, flag] // reported',
							'export function data(count: number, value: string | boolean) { return [count, value] }',
							'export function chosen(count: number, mode: Mode) { return [count, mode] }',
							'export function keyed(count: number, options: {readonly active: boolean}) { return [count, options.active] }',
							'export const mapped = Array.map([1], (count: number, first: boolean) => [count, first])',
							'export const handlers = {toggle: (open: boolean) => open}',
							'export const curried = Array.map([1], count => (flag: boolean) => [count, flag])',
							"export const traced = Effect.fn('Choices.traced')(function* (flag: boolean) { return yield* Effect.succeed(flag) }) // reported",
							'export const untraced = Effect.fnUntraced(function* (flag: boolean) { return yield* Effect.succeed(flag) }) // reported',
							'export class Holder { set(flag: boolean) { return flag } } // reported'
						],
						'\n'
					)
				}),
				'no-boolean-parameter'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)
	testApi.effect(
		'groups the trailing flags of a function only this file calls into one options object, in argument order',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource(
				{
					'flags.ts': Array.join(
						[
							"import {Effect} from 'effect'",
							'',
							'declare function first(): boolean',
							'function row(title: string, active: boolean, fresh?: boolean, quiet = false) {',
							'\treturn {active, fresh, quiet, title}',
							'}',
							'const chip = (label: string, wide: boolean) => [label, wide]',
							'const load = Effect.fnUntraced(function* (id: string, cached: boolean) {',
							'\treturn yield* Effect.succeed([id, cached])',
							'})',
							'function shared(id: string, cached: boolean) { return [id, cached] }',
							'function padded(id: string, extra: string[] = [], cached = false) { return [id, extra, cached] }',
							'function loose(id: string, cached = false) { return [id, cached] }',
							'function leading(open: boolean, id: string) { return [open, id] }',
							'export function exported(id: string, cached: boolean) { return [id, cached] }',
							'declare const active: boolean',
							"export const rows = [row('a', active), row('b', first(), true, true), chip('c', false)]",
							"export const loaded = load('d', true)",
							"export const passed = [shared, shared('e', false), leading(true, 'f'), exported('g', true), padded('h'), loose('i', active)]",
							''
						],
						'\n'
					)
				},
				['--fix']
			)
			assert.deepStrictEqual(result.sources, [
				Array.join(
					[
						"import {Effect} from 'effect'",
						'',
						'declare function first(): boolean',
						'function row(title: string, options: {readonly active: boolean; readonly fresh?: boolean; readonly quiet: boolean}) {',
						'\treturn {active: options.active, fresh: options.fresh, quiet: options.quiet, title}',
						'}',
						'const chip = (label: string, options: {readonly wide: boolean}) => [label, options.wide]',
						'const load = Effect.fnUntraced(function* (id: string, options: {readonly cached: boolean}) {',
						'\treturn yield* Effect.succeed([id, options.cached])',
						'})',
						'function shared(id: string, cached: boolean) {',
						'\treturn [id, cached]',
						'}',
						'function padded(id: string, extra: string[] = [], cached = false) {',
						'\treturn [id, extra, cached]',
						'}',
						'function loose(id: string, cached = false) {',
						'\treturn [id, cached]',
						'}',
						'function leading(open: boolean, id: string) {',
						'\treturn [open, id]',
						'}',
						'export function exported(id: string, cached: boolean) {',
						'\treturn [id, cached]',
						'}',
						'declare const active: boolean',
						'export const rows = [',
						"\trow('a', {active, quiet: false}),",
						"\trow('b', {active: first(), fresh: true, quiet: true}),",
						"\tchip('c', {wide: false})",
						']',
						"export const loaded = load('d', {cached: true})",
						'export const passed = [',
						'\tshared,',
						"\tshared('e', false),",
						"\tleading(true, 'f'),",
						"\texported('g', true),",
						"\tpadded('h'),",
						"\tloose('i', active)",
						']',
						''
					],
					'\n'
				)
			])
		})
	)
	testApi.effect(
		'keeps initialization in entry points while imports can describe work for later',
		Effect.fnUntraced(function* () {
			const start = 'declare function start(): void\nstart()'
			const inputs = {
				'apps/notes/src/iphone/main.ts': start,
				'apps/notes/src/notes/server.test.ts': start,
				'apps/notes/src/notes/server.ts': `declare function start(): void
if (typeof document !== 'undefined') start() // reported
export function launch() { start() }`,
				'apps/notes/src/server.ts': start,
				'apps/notes/src/web/main.ts': start,
				'packages/runtime/src/web/main.ts': `declare const state: {active: boolean}
state.active = true // reported
export const timer = setInterval(() => { state.active = false }, 1000) // reported
export class Channels {
	readonly local = new BroadcastChannel('local')
	static readonly shared = new BroadcastChannel('shared') // reported
}
export const channel = new self.BroadcastChannel('sync') // reported
export const frame = self.requestAnimationFrame(() => {}) // reported
declare const window: {WebSocket: new () => object}
export const local = new window.WebSocket()
declare function fetch(): string
export const label = fetch()`,
				'tools/build/src/web.ts': start,
				'tools/create/app/template/src/items/web.ts': `${start} // reported`,
				'tools/create/app/template/src/web/main.ts': start,
				'tools/create/package/template/src/shared/schema.ts': `${start} // reported`,
				'tools/create/src/dispatch.ts': `${start} // reported`
			}
			const result = yield* lintSource(inputs)
			const names = Record.keys(inputs)
			const findings = Array.filter(
				result.stdout.diagnostics,
				diagnostic => diagnostic.code === '@deslop/lint(no-import-side-effects)'
			)
			assert.deepStrictEqual(
				Array.sort(locations(names, findings), String.Order),
				Array.sort(markedLocations(names, result.sources), String.Order)
			)
		})
	)
	// The repository's own selectors in vite.config.ts, beside the forms each one spares; an override's file glob never matches a fixture outside the repository.
	testApi.effect(
		'reports the repository selectors and spares their neighbours',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'apps/notes/src/notes/server.ts': Array.join(
					[
						'declare const Config: {string(name: string): unknown}',
						'declare const Rpc: {make(name: string): unknown}',
						'declare const RcMap: {make(options: unknown): unknown}',
						'declare const Semaphore: {make(permits: number): unknown}',
						'declare const host: string',
						"export const own = Config.string('APP_URL') // reported",
						"export const port = Config.string('PORT')",
						"export const watched = Rpc.make('watchNotes') // reported",
						"export const history = Rpc.make('notes.history')",
						// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- the fixture holds the viewport the selector rejects.
						"export const pinned = 'width=device-width, maximum-scale=1' // reported",
						"export const zoomed = 'width=device-width, maximum-scale=1.5'",
						'export const locks = RcMap.make({lookup: () => Semaphore.make(1)}) // reported',
						'export const pool = RcMap.make({lookup: () => Semaphore.make(4)})',
						"export const clock = new Intl.DateTimeFormat('en') // reported",
						"export const scope = 'https://scope.mp281x.xyz/api' // reported",
						'export const built = `https://${host}.mp281x.xyz` // reported',
						"export const local = 'http://localhost:3000'"
					],
					'\n'
				)
			})
			const names = ['apps/notes/src/notes/server.ts']
			assert.deepStrictEqual(
				Array.sort(
					locations(
						names,
						Array.filter(
							result.stdout.diagnostics,
							diagnostic => diagnostic.code === '@deslop/lint(no-restricted-syntax)'
						)
					),
					String.Order
				),
				Array.sort(markedLocations(names, result.sources), String.Order)
			)
		})
	)
	testApi.effect(
		'names package and tool files for their topic and leaves app files to the app layout',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'apps/notes/src/notes/format.ts': 'export const value = 1',
				'packages/notes/src/shared/format.ts': 'export const value = 1',
				'packages/notes/src/shared/types.ts': 'export const value = 1',
				'tools/notes/src/lib/utils.ts': 'export const value = 1'
			})
			assert.deepStrictEqual(
				locations(
					['packages/notes/src/shared/types.ts', 'tools/notes/src/lib/utils.ts'],
					Array.filter(result.stdout.diagnostics, diagnostic => diagnostic.code === '@deslop/lint(topic-file-name)')
				),
				['packages/notes/src/shared/types.ts:1', 'tools/notes/src/lib/utils.ts:1']
			)
		})
	)
	testApi.effect(
		'keeps every app in the feature layout',
		Effect.fnUntraced(function* () {
			const source = 'export const value = 1'
			const inputs = {
				'apps/deploy/app.config.ts': source,
				'apps/deploy/helpers.ts': source,
				'apps/deploy/src/app.ts': source,
				'apps/deploy/src/exposures/contract.ts': source,
				'apps/deploy/src/exposures/handlers.test.ts': source,
				'apps/deploy/src/exposures/lib/format.ts': source,
				'apps/deploy/src/exposures/utils.ts': source,
				'apps/deploy/src/iphone/main.ts': source,
				'apps/deploy/src/iphone/origin.ts': source,
				'apps/deploy/src/iphone/router.ts': source,
				'apps/deploy/src/iphone/session.ts': source,
				'apps/deploy/src/lib/format.ts': source,
				'apps/deploy/src/metrics/server.ts': source,
				'apps/deploy/src/screens/items.ts': source,
				'apps/deploy/src/server/main.ts': source,
				'apps/deploy/src/stray.ts': source,
				'apps/deploy/src/web/main.ts': source,
				'apps/deploy/src/web/render.ts': source,
				'apps/fresh/src/lib/format.ts': source,
				'apps/portfolio/src/lib/format.ts': source,
				'tools/create/app/template/src/lib/format.ts': source
			}

			const reported = pipe(
				(yield* lintSource(inputs)).stdout.diagnostics,
				Array.filter(diagnostic => diagnostic.code === '@deslop/lint(app-layout)'),
				Array.flatMap(diagnostic => inputsOf(Record.keys(inputs), diagnostic)),
				Array.sort(String.Order)
			)
			assert.deepStrictEqual(reported, [
				'apps/deploy/helpers.ts',
				'apps/deploy/src/exposures/lib/format.ts',
				'apps/deploy/src/exposures/utils.ts',
				'apps/deploy/src/iphone/origin.ts',
				'apps/deploy/src/iphone/router.ts',
				'apps/deploy/src/iphone/session.ts',
				'apps/deploy/src/lib/format.ts',
				'apps/deploy/src/screens/items.ts',
				'apps/deploy/src/server/main.ts',
				'apps/deploy/src/stray.ts',
				'apps/deploy/src/web/render.ts',
				'apps/fresh/src/lib/format.ts',
				'apps/portfolio/src/lib/format.ts',
				'tools/create/app/template/src/lib/format.ts'
			])
		})
	)
	testApi.effect(
		'reports single-use forwarding and one-call bodies at every caller count',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'wrappers.ts': Array.join(
					[
						"import {Effect, Number} from 'effect'",
						'type Original = {id: string}',
						'export type Alias = Original',
						'function rounded(value: number) { return Number.round(value, 1) }',
						'export const points = [rounded(1.25), rounded(2.25)]',
						'function shared(value: number) { return Number.round(value) }',
						'export const sharedPoints = [shared(1.25), shared(2.25)]',
						'const read = Effect.fnUntraced(function* (id: string) { return yield* Effect.succeed(id) })',
						'export const task = read("a")',
						'const traced = Effect.fn("Task.read")(function* (id: string) { return yield* Effect.succeed(id) })',
						'export const namedTask = traced("b")'
					],
					'\n'
				)
			})
			assert.lengthOf(
				Array.filter(customCodes(result.stdout), code => code === '@deslop/lint(no-pass-through-name)'),
				5
			)
		})
	)
	testApi.effect(
		'fixes call forms to a convergent pipeline without moving effectful arguments',
		Effect.fnUntraced(function* () {
			const fixed = yield* lintSource(
				{
					'calls.ts': Array.join(
						[
							"import {Array, Context, Effect, Option, pipe, String} from 'effect'",
							'declare const values: number[]',
							'declare const read: () => number',
							'declare const readValues: () => number[]',
							'declare const count: number',
							'declare const transform: (values: number[], count: number) => number[]',
							'export const one = pipe(values, Array.take(2))',
							'export const nested = Array.join(Array.map(values, value => `${value}`), ",")',
							'export const applied = Array.take(2)(values)',
							'export const ordered = Array.take(Array.drop(values, read()), read())',
							'export function replace(input: {replacement: string}, subject: () => string) { return String.replace("x", input.replacement)(subject()) }',
							'export const search = String.includes("b", 1)("abc")',
							'export const slice = String.slice(1, 2)("abc")',
							'export const curriedOnly = String.normalize("NFC")("text")',
							'export const unchanged = pipe(values, Array.drop(1), Array.take(2))',
							'export const unsafe = Array.take(read())(readValues())',
							'export class Service extends Context.Service<Service, {}>()("Service") {}',
							'export const forwarding = pipe(Option.some(1), value => Option.filter(value, value => value > 0), value => Option.map(value, value => value + 1))',
							'export const singleForward = pipe(values, value => Array.take(value, 2))',
							'export const appliedArrow = (value => Array.take(value, 2))(values)',
							'export const ordinaryForward = pipe(values, value => transform(value, 2))',
							'export const ordinaryApplied = (value => transform(value, 2))(values)',
							'export function shadow(Array: {take: (value: number) => number}) { return Array.take(count) }'
						],
						'\n'
					)
				},
				['--fix']
			)
			const source = fixed.sources[0] ?? ''
			assert.include(source, 'Array.take(values, 2)')
			assert.include(source, 'export const singleForward = Array.take(values, 2)')
			assert.include(source, 'export const appliedArrow = Array.take(values, 2)')
			assert.include(source, 'export const ordinaryForward = transform(values, 2)')
			assert.include(source, 'export const ordinaryApplied = transform(values, 2)')
			assert.include(source, 'Array.map(value => `${value}`)')
			assert.include(source, 'Array.take(Array.drop(values, read()), read())')
			assert.include(source, "Context.Service<Service, {}>()('Service')")
			assert.include(source, 'Option.filter(value => value > 0)')
			assert.include(source, "String.replace('x', input.replacement)(subject())")
			assert.include(source, "String.includes('abc', 'b', 1)")
			assert.include(source, "String.slice('abc', 1, 2)")
			assert.include(source, "String.normalize('NFC')('text')")
			assert.include(source, 'Array.take(read())(readValues())')
			assert.lengthOf(
				Array.filter(fixed.stdout.diagnostics, diagnostic => diagnostic.code === '@deslop/lint(effect-call-form)'),
				3
			)
			assert.deepStrictEqual((yield* lintSource({'calls.ts': source}, ['--fix'])).sources, fixed.sources)
		})
	)
	testApi.effect(
		'fixes immutable reads, arithmetic, inert effects and predicate duals without confusing curried options',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource(
				{
					'calls.ts': Array.join(
						[
							"import {Array, Effect, Layer, Number, Schema, Stream, String, pipe} from 'effect'",
							'declare const values: number[]',
							'declare const offset: number',
							'declare const span: Parameters<typeof Effect.withParentSpan>[1]',
							'class Missing extends Schema.TaggedError<Missing, {readonly brand: unique symbol}>()("Missing", {}) {}',
							'export function page(offset: number, limit: number) { return Array.take(Array.drop(values, offset), limit + 2) }',
							'export const lazy = Effect.andThen(Effect.as(Effect.void, 1), Effect.sync(() => 2))',
							'export const sleeping = Effect.andThen(Effect.as(Effect.void, 1), Effect.sleep("1 second"))',
							'export const promised = Effect.andThen(Effect.as(Effect.void, 1), Effect.promise(async () => 2))',
							'export const strings = Array.map(Array.filter(["a"], String.includes("a")), String.slice(0, 1))',
							'export const caught = pipe(Effect.fail(Missing.make({})), Effect.catchTag("Missing", error => Effect.succeed(error._tag)), Effect.as(1))',
							'export const appliedCatch = Effect.catchTag("Missing", error => Effect.succeed(error._tag))(Effect.fail(Missing.make({})))',
							'export const traversed = pipe(values, Effect.forEach(value => Effect.succeed(value), {concurrency: "unbounded"}), Effect.as(1))',
							'export const zipped = pipe(Effect.succeed(1), Effect.zip(Effect.succeed(2), {concurrent: true}), Effect.as(1))',
							'export const appliedTraversal = Effect.forEach(value => Effect.succeed(value), {concurrency: "unbounded"})(values)',
							'export const appliedZip = Effect.zip(Effect.succeed(2), {concurrent: true})(Effect.succeed(1))',
							'export const spanned = Effect.withSpan("Task.read", {attributes: {offset}})(Effect.succeed(1))',
							'export const parented = Effect.withParentSpan(span)(Effect.succeed(1))',
							'export const scoped = Effect.withSpanScoped("Task.read")(Effect.succeed(1))',
							'export const stream = Stream.withSpan("Task.read")(Stream.empty)',
							'export const layer = Layer.withSpan("Task.read")(Layer.empty)',
							'export const annotations = Effect.annotateLogsScoped("key", "value")',
							'export const schema = pipe(Schema.Int, Schema.withDecodingDefaultTypeKey(Effect.succeed(30)))',
							'export const appliedSchema = Schema.withDecodingDefaultTypeKey<typeof Schema.Int>(Effect.succeed(30))(Schema.Int)'
						],
						'\n'
					)
				},
				['--fix']
			)
			const source = result.sources[0] ?? ''
			assert.include(source, 'Array.drop(offset),')
			assert.include(source, 'Array.take(limit + 2)')
			assert.include(source, "Effect.catchTag('Missing', error => Effect.succeed(error._tag))")
			assert.include(
				source,
				"export const appliedCatch = Effect.catchTag(Effect.fail(Missing.make({})), 'Missing', error =>"
			)
			assert.include(source, "Effect.forEach(value => Effect.succeed(value), {concurrency: 'unbounded'})")
			assert.include(source, 'Effect.zip(Effect.succeed(2), {concurrent: true})')
			assert.include(source, 'export const appliedTraversal = Effect.forEach(values,')
			assert.include(
				source,
				'export const appliedZip = Effect.zip(Effect.succeed(1), Effect.succeed(2), {concurrent: true})'
			)
			assert.include(source, "Effect.withSpan(Effect.succeed(1), 'Task.read', {attributes: {offset}})")
			assert.include(source, 'Effect.withParentSpan(Effect.succeed(1), span)')
			assert.include(source, "Effect.withSpanScoped(Effect.succeed(1), 'Task.read')")
			assert.include(source, "Stream.withSpan(Stream.empty, 'Task.read')")
			assert.include(source, "Layer.withSpan(Layer.empty, 'Task.read')")
			assert.include(source, "Effect.annotateLogsScoped('key', 'value')")
			assert.include(source, 'pipe(Schema.Int, Schema.withDecodingDefaultTypeKey(Effect.succeed(30)))')
			assert.include(
				source,
				'pipe(Schema.Int, Schema.withDecodingDefaultTypeKey<typeof Schema.Int>(Effect.succeed(30)))'
			)
			assert.deepStrictEqual(reportedLines(result, 'effect-call-form').reported, [])
			assert.deepStrictEqual((yield* lintSource({'calls.ts': source}, ['--fix'])).sources, result.sources)
		})
	)
	testApi.effect(
		'reports non-forwarding immediately applied arrows without manufacturing an unsafe fix',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource(
				{
					'arrows.ts': Array.join(
						[
							"import {Array, pipe} from 'effect'",
							'declare const values: number[]',
							'declare const consume: (values: number[]) => number[]',
							'export const doubled = ((value: number) => value + value)(2) // reported',
							'export const parenthesized = (((value: number) => value + value))(2) // reported',
							'export const forwarded = pipe(values, value => consume(value), Array.length) // reported',
							'export const captured = pipe(values, value => consume(value, () => value = []), Array.length)'
						],
						'\n'
					)
				},
				['--fix']
			)
			const lines = reportedLines(result, 'effect-call-form')
			assert.deepStrictEqual(lines.reported, lines.marked)
			assert.include(result.sources[0] ?? '', 'value + value)(2)')
		})
	)
	testApi.effect(
		'leaves empty, chained and typed three-step pipes to Effect and preserves the receiver on one-step calls',
		Effect.fnUntraced(function* () {
			const source = Array.join(
				[
					"import {Effect, Option, pipe} from 'effect'",
					'',
					'declare const task: Effect.Effect<number>',
					'export const empty = pipe(task)',
					'export const chained = pipe(pipe(task, Effect.as(1)), Effect.as(2))',
					'export const nested = Effect.as(Effect.as(Effect.as(task, 1), 2), 3)',
					'export function load(id: string) { return Effect.gen(function* () { yield* Effect.logDebug(id); return id }) }',
					'export function apply(reader: {base: number; project: (n: number) => number}) { return pipe(2, reader.project) } // reported',
					'export function forward(reader: {project: (n: number) => number}, next: () => number) { return pipe(next(), value => reader.project(value)) } // reported',
					'export function calculate(change: () => number) {',
					'	let project = (n: number) => n + 1',
					'	project = n => n * 10',
					'	return pipe(change(), project) // reported',
					'}',
					'export const unwrapped = pipe(Option.some(1), Option.getOrThrow) // reported'
				],
				'\n'
			)
			const original = yield* lintSource({'steps.ts': source})
			const lines = reportedLines(original, 'effect-call-form')
			assert.deepStrictEqual(lines.reported, lines.marked)
			assert.includeMembers(Array.map(original.stdout.diagnostics, Struct.get('code')), [
				'effecttsgo(effect-fn-opportunity)',
				'effecttsgo(missed-pipeable-opportunity)',
				'effecttsgo(unnecessary-pipe)',
				'effecttsgo(unnecessary-pipe-chain)'
			])
			const result = yield* lintSource({'steps.ts': source}, ['--fix'])
			assert.include(result.sources[0] ?? '', 'pipe(2, reader.project)')
			assert.include(result.sources[0] ?? '', 'pipe(next(), value => reader.project(value))')
			assert.include(result.sources[0] ?? '', 'pipe(change(), project)')
			assert.include(result.sources[0] ?? '', 'Option.getOrThrow(Option.some(1))')
		})
	)
	testApi.effect(
		'names atoms produced from an inline runtime',
		Effect.fnUntraced(function* () {
			assert.lengthOf(
				Array.filter(
					(yield* lintSource({
						'atoms.ts':
							"import {Atom} from 'effect/reactivity'\nimport {Effect, Layer} from 'effect'\nexport const bad = Atom.runtime(Layer.empty).atom(Effect.void)\nexport const goodAtom = Atom.runtime(Layer.empty).atom(Effect.void)"
					})).stdout.diagnostics,
					diagnostic => String.includes(diagnostic.message, 'an atom with the Atom suffix')
				),
				1
			)
		})
	)
	testApi.effect(
		'rejects copying fold accumulators while keeping scalar, persistent and fixed-shape folds',
		Effect.fnUntraced(function* () {
			const source = [
				"import {Array, Boolean, HashMap, MutableList, Record, pipe} from 'effect'",
				'',
				'declare const items: string[]',
				'export const badSpread = Array.reduce(items, [], (all, item) => [...all, item])',
				'export const badPrepend = Array.reduceRight(items, [], (all, item) => [item, ...all])',
				'export const badRecord = Array.reduce(items, {}, (all, item) => ({...all, [item]: item}))',
				'export const badAppend = Array.reduce(items, [], (all, item) => Array.append(all, item))',
				'export const badOptionalCopy = Array.reduce(items, [], (all, item) => Array.append?.(all, item))',
				'export const badAppendAll = Array.reduce(items, [], (all, item) => Array.appendAll(all, [item]))',
				'export const badPrependAll = Array.reduce(items, [], (all, item) => Array.prependAll(all, [item]))',
				'export const badRightAppendAll = Array.reduce(items, [], (all, item) => Array.appendAll([item], all))',
				'export const badRightPrependAll = Array.reduce(items, [], (all, item) => Array.prependAll([item], all))',
				'export const badCurriedAppendAll = Array.reduce(items, [], (all, item) => Array.appendAll(all)([item]))',
				'export const badCurriedPrependAll = Array.reduce(items, [], (all, item) => Array.prependAll(all)([item]))',
				'export const badPipedAppendAll = Array.reduce(items, [], (all, item) => pipe([item], Array.appendAll(all)))',
				'export const badPipedPrependAll = Array.reduce(items, [], (all, item) => pipe([item], Array.prependAll(all)))',
				'export const badSet = Array.reduce(items, {}, (all, item) => Record.set(all, item, item))',
				'export const badCurried = pipe(items, Array.reduce([], (all, item) => Array.prepend(item)(all)))',
				'export const badPipe = Array.reduce(items, [], (all, item) => pipe(all, Array.append(item)))',
				'export const badCurriedSet = Array.reduce(items, {}, (all, item) => Record.set(item, item)(all))',
				'export const badFunction = Array.reduce(items, [], function (all, item) { return [...all, item] })',
				'export const badBranch = Array.reduce(items, [], (all, item) => Boolean.match(item.length > 0, {onFalse: () => all, onTrue: () => [...all, item]}))',
				'export const badNested = Array.reduce(items, {rows: []}, (state, item) => ({...state, rows: Array.append(state.rows, item)}))',
				'export const badNestedSpread = Array.reduce(items, {rows: []}, (state, item) => ({rows: [...state.rows, item]}))',
				'export const badRecordFold = Record.reduce({a: 1}, [], (all, n) => [...all, n])',
				'export const badState = Array.mapAccum(items, [], (all, item) => [[...all, item], item])',
				'export const badDuplicate = Array.reduce(items, [], (all, item) => [...all, ...all, item])',
				'export const goodScalar = Array.reduce(items, 0, (all, item) => all + item.length)',
				'export const goodPersistent = Array.reduce(items, HashMap.empty(), (all, item) => HashMap.set(all, item, item))',
				'export const goodFixed = Array.reduce(items, {count: 0}, (all, item) => ({...all, count: all.count + item.length}))',
				'export const goodCollector = Array.reduce(items, MutableList.make(), (all, item) => { MutableList.append(all, item); return all })',
				'export const goodElement = Array.reduce(items, [], (all, item) => [all, item])',
				'export const goodAppendElement = Array.reduce(items, [], (all, item) => Array.append([item], all))',
				'export const goodPrependElement = Array.reduce(items, [], (all, item) => Array.prepend([item], all))',
				'export const goodCurriedElement = Array.reduce(items, [], (all, item) => Array.append(all)([item]))',
				'export const goodPipedElement = Array.reduce(items, [], (all, item) => pipe([item], Array.prepend(all)))',
				'export const goodRecordValue = Array.reduce(items, {}, (all, item) => Record.set({}, item, all))',
				'export const goodBareAppendAll = Array.reduce(items, Array.empty<unknown>(), (all, item) => [item, Array.appendAll(all)])',
				'export const goodBarePrependAll = Array.reduce(items, Array.empty<unknown>(), (all, item) => [item, Array.prependAll(all)])',
				'export const goodShadow = Array.reduce(items, [], (all, item) => { const copy = (all: string[]) => [...all, item]; return [all, copy(items)] })',
				'export const goodOther = Array.reduce(items, [], (all, item) => [...items, item])',
				'export const goodReset = Array.reduce(items, [], (all, item) => pipe(all, () => [], Array.append(item)))',
				'export function goodLocal(Array: {reduce: Function}) { return Array.reduce(items, [], (all, item) => [...all, item]) }'
			]
			const result = yield* lintSource({'copies.ts': Array.join(source, '\n')})
			assert.strictEqual(result.stderr, '')
			assert.deepStrictEqual(
				pipe(
					result.stdout.diagnostics,
					Array.filter(diagnostic => diagnostic.code === '@deslop/lint(no-accumulating-copy)'),
					Array.map(diagnostic => source[Number.decrement(diagnostic.labels[0]?.span.line ?? 0)] ?? ''),
					Array.sort(String.Order)
				),
				pipe(
					source,
					Array.filter(
						line => String.startsWith(line, 'export const bad') || String.startsWith(line, 'export function bad')
					),
					Array.sort(String.Order)
				)
			)
		})
	)

	testApi.effect(
		'reports every project-specific invalid state',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'invalid.ts': Array.join(
					[
						"import {Array, Context, Effect, Layer, Option as Maybe, Schema, SchemaGetter, SchemaTransformation, identity, pipe} from 'effect'",
						'',
						'declare const input: unknown',
						'declare const source: string',
						'declare const values: string[]',
						'const mappedValues = values.map(value => value.length)',
						'const decode =Schema.decodeUnknownSync(Schema.String)',
						'const operations = {decode: Schema.decodeUnknownSync(Schema.String)}',
						'export const frozen = Object.freeze({decode: Schema.decodeUnknownSync(Schema.String)})',
						'class Codecs { decode = Schema.decodeUnknownSync(Schema.String) }',
						'const decoders = [Schema.decodeUnknownSync(Schema.String)]',
						'const IsString = Schema.is(Schema.String)',
						'const AssertString = Schema.asserts(Schema.String)',
						'let assigned = decode',
						'assigned = Schema.decodeUnknownSync(Schema.String)',
						'const MissingType = Schema.Struct({value: Schema.String})',
						'type NonEmpty = typeof NonEmpty.Type',
						'const NonEmpty = Schema.String.check(Schema.isMinLength(1))',
						'type PipedNonEmpty = typeof PipedNonEmpty.Type',
						'const PipedNonEmpty = pipe(Schema.String, Schema.check(Schema.isNonEmpty()))',
						'type PipedTrimmed = typeof PipedTrimmed.Type',
						'const PipedTrimmed = Schema.String.pipe(Schema.check(Schema.isTrimmed()))',
						'const MissingFluent = Schema.String.annotate({description: "value"})',
						'const MissingTransform = Schema.decodeTo(Schema.Number, SchemaTransformation.transform({decode: Number, encode: String}))(Schema.String)',
						'const MissingDecode = Schema.decode({decode: SchemaGetter.transform(identity), encode: SchemaGetter.transform(identity)})(Schema.String)',
						'const MissingEncode = Schema.encode({decode: SchemaGetter.transform(identity), encode: SchemaGetter.transform(identity)})(Schema.String)',
						'type Tree = typeof Tree.Type',
						'const Tree: Schema.Codec<Tree> = Schema.Struct({children: Schema.Array(Schema.suspend((): Schema.Codec<Tree> => Tree))})',
						'export type Public = typeof Public.Type',
						'const Public = Schema.Struct({name: Schema.String})',
						'type Private = typeof Private.Type',
						'export const Private = Schema.Struct({name: Schema.String})',
						'type InlineType = typeof InlineType.Type',
						'const InlineType = Schema.Struct({name: Schema.String})',
						'export {type InlineType}',
						'export function publicName(value: typeof Public.Type) { return value.name }',
						'class Clock extends Context.Service<Clock, {now: Effect.Effect<number>; get tick(): Effect.Effect<void>}>()("Clock") {}',
						'const makeClock = Effect.gen(function* () { return {now: Effect.succeed(1), tick: () => Effect.void} })',
						'declare const ClockLive: {layer: Layer.Layer<Clock>}',
						'const clockService = ClockLive.layer',
						'const clockLayers = Layer.mergeAll(Layer.effect(Clock, makeClock), clockService)',
						'const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))(source)',
						'function forward(value: string) { return consume(value) }',
						'function ready() { return source.length > 0 }',
						'const noValues = values.length === 0',
						'function run() { consume(source) }',
						'function consume(value: string) { return value.length }',
						'function sourceLength(value: {text: string}) { return consume(value.text) }',
						'const measured = sourceLength({text: source})',
						'const callbacks = {consume: (value: string) => consume(value)}',
						'const alias = source',
						'export const legacyAlias = consume',
						'const notFound = () => Array.empty<string>()',
						'const emptyNames = () => "none"',
						'declare const maybe: Maybe.Option<string>',
						'const unwrapped = Maybe.isSome(maybe) ? maybe.value : ""',
						'declare const loosely: string | null | undefined',
						'const present = loosely !== null && loosely !== undefined',
						'const absent = Array.isArrayEmpty(values) || loosely === null || loosely === undefined',
						'declare const holder: {slot: Maybe.Option<string>}',
						'function slotLength() { if (Maybe.isNone(holder.slot)) return 0; return holder.slot.value.length }',
						'function kind(value: number) { switch (value) { case 1: return "one"; default: return "many" } }',
						'const namesA = emptyNames()',
						'const namesB = emptyNames()',
						'const asyncConstant = async () => "ready"',
						'const recipients = Array.isArray(input) ? input : [input]',
						'const wrapped = !Array.isArray(input) ? [input] : input',
						'function isText(value: unknown): value is string { return typeof value === "string" }',
						'const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)',
						'const label = "ready"',
						'const labelled = consume(label)',
						'declare function download(id: string): Promise<string>',
						'const handlers = {load: (id: string) => Effect.tryPromise(() => download(id)), size: (id: string) => pipe(id, Effect.succeed)}',
						'function greet(name: string): string { return `hi ${name}` }',
						'function logName(name: string): void { consume(name) }',
						'declare class Box { constructor(size: number) }',
						'const makeBox = (size: number): Box => new Box(size)',
						'export const makeBytes = (): Uint8Array => new Uint8Array(4)',
						'function slotPair() { const slot = holder.slot; return [slot, slot] }',
						'const keyed = "slot" in holder',
						'function succeed(value: number) { return Effect.succeed(value) }',
						'function withHead(rest: string[]) { return Array.prepend("a")(rest) }',
						'const lazy = Effect.suspend((): Effect.Effect<number> => Effect.succeed(1))',
						'function described(): string { return described.name }',
						'const empties: string[] = []',
						'class Missing extends Schema.TaggedError<Missing, {readonly brand: unique symbol}>()("Missing", {}) {}',
						'const failing = Effect.gen(function* () { yield* Effect.void; return yield* Effect.fail(new Missing()) })',
						'const failingFn = Effect.fn("failing")(function* (id: string) { yield* Effect.logInfo(id); return yield* Effect.fail(Missing.make({})) })',
						'// oxlint-disable-next-line eqeqeq',
						'const loose = source == "ready"',
						'// oxlint-disable-next-line @deslop/lint/sort-keys -- this input keeps its order',
						'const unsortedKeys = {b: 1, a: 2}',
						DISABLE_EFFECT,
						'export {AssertString, Clock, clockLayers, Codecs, NonEmpty, PipedNonEmpty, PipedTrimmed, absent, IsString, Maybe, MissingDecode, MissingEncode, MissingFluent, MissingTransform, MissingType, Tree, alias, assigned, asyncConstant, callbacks, decode, decoded, decoders, empties, failing, failingFn, forward, handlers, input, isRecord, isText, labelled, loose, kind, mappedValues, measured, keyed, namesA, namesB, noValues, present, slotLength, slotPair, notFound, operations, ready, recipients, run, succeed, unsortedKeys, unwrapped, withHead, wrapped}',
						// An exported binding keeps its return type as its contract; these stay local.
						'export const annotated = [greet, logName, makeBox, lazy, described]'
					],
					'\n'
				)
			})
			assert.strictEqual(result.exitCode, ChildProcessSpawner.ExitCode(1))
			assert.deepStrictEqual(
				customCodes(result.stdout),
				Array.sort(
					[
						'@deslop/lint(no-barrel-module)',
						'@deslop/lint(effect-call-form)',
						'@deslop/lint(effect-call-form)',
						'@deslop/lint(no-pass-through-name)',
						'@deslop/lint(library-operation)',
						'@deslop/lint(no-pass-through-name)',
						'@deslop/lint(effect-call-form)',
						'@deslop/lint(effect-call-form)',
						'@deslop/lint(library-operation)',
						'@deslop/lint(library-operation)',
						'@deslop/lint(name-by-kind)',
						'@deslop/lint(name-by-kind)',
						'@deslop/lint(library-operation)',
						'@deslop/lint(library-operation)',
						'@deslop/lint(library-operation)',
						'@deslop/lint(library-operation)',
						'@deslop/lint(library-operation)',
						'@deslop/lint(library-operation)',
						'@deslop/lint(no-redundant-annotation)',
						'@deslop/lint(no-redundant-annotation)',
						'@deslop/lint(no-redundant-annotation)',
						'@deslop/lint(no-redundant-annotation)',
						'@deslop/lint(no-pass-through-name)',
						'@deslop/lint(no-property-alias)',
						'@deslop/lint(no-pass-through-name)',
						'@deslop/lint(no-redundant-annotation)',
						'@deslop/lint(no-redundant-annotation)',
						'@deslop/lint(no-reinvented-schema)',
						'@deslop/lint(no-reinvented-schema)',
						'@deslop/lint(no-reinvented-schema)',
						'@deslop/lint(no-renamed-import)',
						'@deslop/lint(no-restricted-syntax)',
						'@deslop/lint(no-restricted-syntax)',
						'@deslop/lint(no-stored-schema-operation)',
						'@deslop/lint(no-stored-schema-operation)',
						'@deslop/lint(no-stored-schema-operation)',
						'@deslop/lint(no-stored-schema-operation)',
						'@deslop/lint(no-stored-schema-operation)',
						'@deslop/lint(no-stored-schema-operation)',
						'@deslop/lint(no-stored-schema-operation)',
						'@deslop/lint(no-stored-schema-operation)',
						'@deslop/lint(no-pass-through-name)',
						'@deslop/lint(no-pass-through-name)',
						'@deslop/lint(no-pass-through-name)',
						'@deslop/lint(no-pass-through-name)',
						'@deslop/lint(no-pass-through-name)',
						'@deslop/lint(no-pass-through-name)',
						'@deslop/lint(no-pass-through-name)',
						'@deslop/lint(no-pass-through-name)',
						'@deslop/lint(no-pass-through-name)',
						'@deslop/lint(no-pass-through-name)',
						'@deslop/lint(no-pass-through-name)',
						'@deslop/lint(no-disable-comment)',
						'@deslop/lint(no-disable-comment)',
						'@deslop/lint(no-unvalidated-json-decode)',
						...Array.replicate('@deslop/lint(schema-class)', 5),
						...Array.replicate('@deslop/lint(schema-type-pair)', 13)
					],
					String.Order
				)
			)
			assert.strictEqual(result.stderr, '')
		})
	)

	testApi.effect(
		'rejects redundant branches and callbacks without rejecting narrowing or consumer-owned exports',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'consumer.ts':
					"import {Schema} from 'effect'\nimport type {TypeOnly} from './type-only.ts'\nimport {ValueOnly} from './value-only.ts'\nexport type Viewed = typeof ValueOnly.Type\nexport const decoded = Schema.decodeSync(ValueOnly)('example' satisfies TypeOnly)",
				'simplification.test.ts': Array.join(
					[
						"import {assert} from '@effect/vitest'",
						"import {Array, Boolean, Effect, Function, Option, String, pipe} from 'effect'",
						'',
						'declare const tags: string[]',
						'declare const maybe: Option.Option<string>',
						'declare const flags: boolean[]',
						'declare const maybeFlag: Option.Option<boolean>',
						'declare const load: Effect.Effect<number, {message: string}>',
						'declare const note: Effect.Effect<{message: string}>',
						'declare const flag: boolean',
						'export function bounded(text: string) { return Boolean.match(String.length(text) > 3, {onFalse: () => text, onTrue: () => String.slice(text, 0, 3)}) }',
						'export function direct(text: string) { if (String.length(text) > 3) return String.slice(text, 0, 3); return text }',
						'function label(done: boolean) { return Boolean.match(done, {onFalse: Function.constant("Running"), onTrue: Function.constant("Done")}) }',
						'export const labelled = label(flag)',
						'export const generator = Effect.gen(function* () { yield* Effect.void; return Boolean.match(flag, {onFalse: Function.constant("Running"), onTrue: Function.constant("Done")}) })',
						'export const grouped = pipe(tags, Array.groupBy(tag => tag))',
						'export const groupedFirst = Array.groupBy(tags, tag => tag)',
						'export const mapped = Option.map(maybe, value => value)',
						'export const identity = Array.groupBy(tags, Function.identity)',
						'export const narrowed = Option.filter((list: string[]) => Array.isReadonlyArrayNonEmpty(list))',
						'export const typed = Array.groupBy(tags, (tag: string) => tag)',
						'export const truths: true[] = Array.filter(flags, (value): value is true => value)',
						'export const trueOption: Option.Option<true> = Option.filter(maybeFlag, (value): value is true => value)',
						'export const indexed = Array.map(tags, (tag, index) => tag + index)',
						'export const expression = Array.map(tags, tag => Boolean.match(flag, {onFalse: () => tag, onTrue: () => String.toUpperCase(tag)}))',
						'export function nested(done: boolean) { if (done) { return Boolean.match(flag, {onFalse: Function.constant("Running"), onTrue: Function.constant("Done")}) } return "Other" }',
						'export function methods(done: boolean) { return Boolean.match(done, {onFalse: Function.constant("Running"), onTrue: Function.constant("Done")}) }',
						'export function computed(done: boolean) { return Boolean.match(done, {["onFalse"]: Function.constant("Running"), onTrue: Function.constant("Done")}) }',
						'export function asynchronous(done: boolean) { return Boolean.match(done, {onFalse: async () => "Running", onTrue: async () => "Done"}) }',
						'export function block(done: boolean) { return Boolean.match(done, {onFalse: Function.constant("Running"), onTrue: Function.constant("Done")}) }',
						'export function curried(done: boolean) { return pipe(done, Boolean.match({onFalse: Function.constant("Running"), onTrue: Function.constant("Done")})) }',
						'export function callbacks(done: boolean) { return Boolean.match(done, {onFalse: Function.constFalse, onTrue: Function.constTrue}) }',
						'export const failures = Effect.gen(function* () {',
						'  assert.strictEqual((yield* Effect.flip(load)).message, "gone")',
						'  const missing = yield* Effect.flip(load)',
						'  assert.strictEqual(missing.message, "gone")',
						'  const piped = yield* pipe(load, Effect.flip)',
						'  assert.strictEqual(piped.message, "gone")',
						'  const value = yield* note',
						'  assert.strictEqual(value.message, "hello")',
						'  return [missing, piped, value]',
						'})'
					],
					'\n'
				),
				'type-only.ts':
					"import {Schema} from 'effect'\nexport type TypeOnly = typeof TypeOnly.Type\nexport const TypeOnly = Schema.String",
				'value-only.ts':
					"import {Schema} from 'effect'\nexport type ValueOnly = typeof ValueOnly.Type\nexport const ValueOnly = Schema.String"
			})
			assert.deepStrictEqual(customCodes(result.stdout), [
				'@deslop/lint(effect-call-form)',
				'@deslop/lint(effect-call-form)',
				'@deslop/lint(effect-call-form)',
				'@deslop/lint(no-boolean-parameter)',
				'@deslop/lint(no-boolean-parameter)',
				'@deslop/lint(no-boolean-parameter)',
				'@deslop/lint(no-boolean-parameter)',
				'@deslop/lint(no-boolean-parameter)',
				'@deslop/lint(no-boolean-parameter)',
				'@deslop/lint(no-boolean-parameter)',
				'@deslop/lint(no-boolean-parameter)',
				'@deslop/lint(no-pass-through-name)',
				'@deslop/lint(no-pass-through-name)',
				'@deslop/lint(no-pass-through-name)',
				'@deslop/lint(no-pass-through-name)',
				'@deslop/lint(test-assertions)',
				'@deslop/lint(test-assertions)',
				'@deslop/lint(test-assertions)',
				...Array.replicate('@deslop/lint(value-choice)', 11)
			])
		})
	)

	testApi.effect(
		'counts filtered matches with one diagnostic while retaining consumed arrays and nonmatching bindings',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'counts.ts': Array.join(
					[
						"import {Array, String, pipe} from 'effect'",
						'',
						'declare const values: string[]',
						'declare const flags: boolean[]',
						'export const count = Array.filter(values, value => value.length > 3).length',
						'export const empty = Array.filter(values, value => value.length > 3).length === 0',
						'export const present = Array.filter(values, value => value.length > 3).length > 0',
						'export const computed = Array["filter"](values, String.isNonEmpty)["length"]',
						'export const refined = Array.filter(flags, (value): value is true => value).length',
						'export const direct = Array.countBy(values, value => value.length > 3)',
						'export const directEmpty = Array.countBy(values, value => value.length > 3) === 0',
						'export const directPresent = Array.countBy(values, value => value.length > 3) > 0',
						'export function kept() { const matches = Array.filter(values, String.isNonEmpty); return {entries: matches, total: matches.length} }',
						'export const native = values.filter(String.isNonEmpty).length',
						'export function shadowed(Array: {filter: (values: string[], predicate: (value: string) => boolean) => string[]}) { return Array.filter(values, String.isNonEmpty).length }',
						'export const curried = pipe(values, Array.filter(String.isNonEmpty)).length',
						'export const optionalCall = Array.filter?.(values, String.isNonEmpty).length',
						'export const optionalMember = Array.filter(values, String.isNonEmpty)?.length',
						'export const optionalCallee = Array?.filter(values, String.isNonEmpty).length',
						'export const spread = Array.filter(...[values, String.isNonEmpty] as const).length',
						'Array.filter(values, String.isNonEmpty).length = 0',
						'Array.filter(values, String.isNonEmpty).length++',
						'delete Array.filter(values, String.isNonEmpty).length',
						';[Array.filter(values, String.isNonEmpty).length] = [0]',
						';({length: Array.filter(values, String.isNonEmpty).length} = {length: 0})',
						';[Array.filter(values, String.isNonEmpty).length = 0] = []',
						';[...Array.filter(values, String.isNonEmpty).length] = []',
						'for (Array.filter(values, String.isNonEmpty).length of [0]) {}',
						'for (Array.filter(values, String.isNonEmpty).length in {zero: 0}) {}',
						'export function defaultRead() { const [count = Array.filter(values, String.isNonEmpty).length] = []; return [count, count] }',
						'export function keyRead(input: Record<number, string>) { const {[Array.filter(values, String.isNonEmpty).length]: value} = input; return [value, value] }',
						'export const someNonZero = Array.filter(values, String.isNonEmpty).length !== 0',
						'export const someAtLeastOne = Array.filter(values, String.isNonEmpty).length >= 1',
						'export const noneBelowOne = Array.filter(values, String.isNonEmpty).length < 1',
						'export const nonZero = values.length !== 0',
						'export const atLeastOne = values.length >= 1',
						'export const belowOne = values.length < 1',
						'export const single = values.length === 1'
					],
					'\n'
				)
			})
			assert.strictEqual(result.stderr, '')
			assert.deepStrictEqual(
				pipe(
					result.stdout.diagnostics,
					Array.filter(diagnostic => Array.contains(['@deslop/lint(library-operation)'], diagnostic.code)),
					Array.sortWith(diagnostic => diagnostic.labels[0]?.span.line ?? 0, Order.Number),
					Array.map(diagnostic => ({code: diagnostic.code, line: diagnostic.labels[0]?.span.line}))
				),
				[
					{code: '@deslop/lint(library-operation)', line: 5},
					{code: '@deslop/lint(library-operation)', line: 6},
					{code: '@deslop/lint(library-operation)', line: 7},
					{code: '@deslop/lint(library-operation)', line: 8},
					{code: '@deslop/lint(library-operation)', line: 9},
					{code: '@deslop/lint(library-operation)', line: 30},
					{code: '@deslop/lint(library-operation)', line: 31},
					{code: '@deslop/lint(library-operation)', line: 32},
					{code: '@deslop/lint(library-operation)', line: 33},
					{code: '@deslop/lint(library-operation)', line: 34},
					{code: '@deslop/lint(library-operation)', line: 35},
					{code: '@deslop/lint(library-operation)', line: 36},
					{code: '@deslop/lint(library-operation)', line: 37}
				]
			)
			assert.deepStrictEqual(
				pipe(
					result.stdout.diagnostics,
					Array.filter(diagnostic => String.includes(diagnostic.message, 'Array.some')),
					Array.map(diagnostic => diagnostic.labels[0]?.span.line ?? 0),
					Array.sort(Order.Number)
				),
				[6, 7, 32, 33, 34]
			)
		})
	)

	testApi.effect(
		'allows valid schemas and semantic owners',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'valid.ts': Array.join(
					[
						"import {Array, Context, Effect, Layer, Result, Schema, SchemaGetter, SchemaTransformation, identity} from 'effect'",
						"import * as EffectArray from 'effect/Array'",
						"import {String} from 'effect/Schema'",
						'',
						'// GitHub caps a page at 100 items.',
						'const LIMIT = 2',
						'const VERSION_PATTERN = /^v/u',
						'declare const input: unknown',
						'declare const names: string[]',
						'const namespaced = EffectArray.map([input], identity)',
						'const singleName = names.length === 1',
						'declare const layer: Layer.Layer<never>',
						'declare const outcome: Result.Result<number, string>',
						'const mappedOutcome = Result.map(outcome, value => value + 2)',
						'const layers = layer.pipe(Layer.provide(layer), Layer.provide(layer), Layer.provide(layer))',
						'declare function combine(left: string, right: string): string',
						'declare const snapshot: {width: number}',
						'declare namespace Ledger { export type Base = {readonly add: (value: number) => Effect.Effect<number>}; export type Shape = Base & {readonly count: Effect.Effect<number>} }',
						'class Ledger extends Context.Service<Ledger, Ledger.Shape>()("Ledger") {}',
						'export class User extends Schema.Class<User, {readonly brand: unique symbol}>("User")({name: Schema.String}) {}',
						'export type CheckedName = typeof CheckedName.Type',
						'export const CheckedName = Schema.String.check(Schema.isMinLength(2))',
						'export type Annotated = typeof Annotated.Type',
						'export const Annotated = Schema.String.annotate({description: "value"})',
						'export type CodeStep = typeof CodeStep.Type',
						'// oxlint-disable-next-line @deslop/lint/schema-class -- a step is one member of the Step union, discriminated by kind and never made on its own',
						'export const CodeStep = Schema.Struct({code: Schema.String, kind: Schema.Literal("code")})',
						'export type CallStep = {readonly do: readonly Step[]; readonly kind: "call"}',
						'// oxlint-disable-next-line @deslop/lint/schema-class -- a step is one member of the Step union, discriminated by kind and never made on its own',
						'export const CallStep = Schema.Struct({do: Schema.Array(Schema.suspend((): Schema.Codec<Step> => Step)), kind: Schema.Literal("call")})',
						'export type Step = CallStep | CodeStep',
						'export const Step = Schema.Union([CallStep, CodeStep])',
						'export class LinearIssue extends Schema.Class<LinearIssue, {readonly brand: unique symbol}>("LinearIssue")({title: Schema.String}) {}',
						'export class Exported extends Schema.Class<Exported, {readonly brand: unique symbol}>("Exported")({name: Schema.String}) {}',
						'export type Normalized = typeof Normalized.Type',
						'export const Normalized = Schema.decodeTo(Schema.Struct({value: Schema.String}), SchemaTransformation.transform({decode: identity, encode: identity}))(Schema.Struct({value: Schema.String}))',
						'export type Decoded = typeof Decoded.Type',
						'export const Decoded = Schema.decode({decode: SchemaGetter.transform(identity), encode: SchemaGetter.transform(identity)})(Schema.String)',
						'export type Encoded = typeof Encoded.Type',
						'export const Encoded = Schema.encode({decode: SchemaGetter.transform(identity), encode: SchemaGetter.transform(identity)})(Schema.String)',
						'const decoded = Schema.decodeUnknownEffect(User)(input)',
						'const encoded = Schema.encodeUnknownSync(Schema.fromJsonString(User))(input)',
						'const decodedMany = Array.map([input], value => Schema.decodeUnknownSync(User)(value))',
						'const isUser = Schema.is(User)(input)',
						'Schema.asserts(User, input)',
						'const Formatter = Schema.toFormatter(User)',
						'function transform(value: string) { return value.length + 2 }',
						'function swap(left: string, right: string) { return `${combine(right, left)}!` }',
						'function withDefault(value = "ready") { return transform(value) * 2 }',
						'const tuple = ["ready", 1] as const',
						'const ensured = Array.ensure(input)',
						'const constants = Array.map([input], () => input)',
						'function identify(value: {id: string}) { return `#${value.id}` }',
						'function circle() { return Math.PI * 2 }',
						'const circles = Array.map([input], circle)',
						'function readSnapshot() { return snapshot.width * 2 }',
						'const snapshots = Array.map([input], readSnapshot)',
						'const DefaultInput = Schema.JsonObject.make({schema: {type: "object"}})',
						'function isCall(node: {type: string}): node is {type: "CallExpression"} { return node.type === "CallExpression" }',
						'const limits = [LIMIT, LIMIT]',
						'const version = "1"',
						'const versionPatterns = [VERSION_PATTERN, VERSION_PATTERN]',
						'const thunks = {size: () => Array.map(names, identity)}',
						'const measure = Effect.fn("Measures.measure")(function* (value: string) { return yield* Effect.succeed(value.length) }, Effect.map(length => length + 2))',
						'const payload: unknown = names',
						'const counts: Record<string, number> = {}',
						'export type FlagKey = typeof FlagKey.Type',
						'export const FlagKey = Schema.Literals(["a", "b"])',
						'const flags: Partial<Record<FlagKey, boolean>> = {}',
						'const labels: {[Key in FlagKey]?: Key} = {}',
						'type Profile = {nickname?: string}',
						'const nickname: Profile["nickname"] = undefined',
						'const noUser: User | null = null',
						'const annotatedName: string = names[0] ?? ""',
						'export type Phase = typeof Phase.Type',
						'export const Phase = Schema.Literals(["idle", "ready"])',
						'declare function currentPhase(): Phase',
						'export const status: string = currentPhase()',
						'export function transition(value: typeof status) { return value.length + 2 }',
						'export const transitioned = transition("done")',
						'function depth(value: number): number { if (value <= 0) return 0; return depth(value - 2) + 2 }',
						'function even(value: number): boolean { if (value === 0) return true; return odd(value - 2) }',
						'function odd(value: number): boolean { if (value === 0) return false; return even(value - 2) }',
						'const countdown = Effect.fn("Valid.countdown")(function* (value: number): Effect.fn.Return<number> { if (value <= 0) return 0; return yield* countdown(value - 2) })',
						'const ping = Effect.fn("Valid.ping")(function* (value: number): Effect.fn.Return<number> { return yield* pong(value) })',
						'const pong = Effect.fnUntraced(function* (value: number): Effect.fn.Return<number> { return yield* pang(value) })',
						'const pang = Effect.fnUntraced(function* (value: number): Effect.fn.Return<number> { if (value <= 0) return 0; return yield* ping(value - 2) })',
						'class Walker { walk(value: number): number { if (value <= 0) return 0; return this.walk(value - 2) + 2 } }',
						'const counter = Array.map([3], function count(value: number): number { if (value <= 0) return 0; return count(value - 2) + 2 })',
						'declare const receiver: {parse: (value: string) => number}',
						'function parseWith(value: string) { return receiver.parse(value) + 2 }',
						'declare function factory(left: string): (right: string) => string',
						'function curried(left: string, right: string) { return factory(left)(right) }',
						'function annotate(annotations: Parameters<typeof Schema.String.annotate>[0]) { return Schema.String.annotate(annotations).annotate({title: "text"}) }',
						'function annotateString(annotations: Parameters<typeof String.annotate>[0]) { return String.annotate(annotations).annotate({title: "text"}) }',
						'declare function fetchName(id: string): Promise<string>',
						'async function loadName(id: string) { return fetchName(id) }',
						'function* echo(value: string) { return transform(value) }',
						'declare class Missing { _tag: "Missing" }',
						'const missing = Effect.fail(new Missing())',
						'const nestedFailure = Effect.fn("Failures.nestedFailure")(function* (id: string) { return yield* Effect.flatMap(Effect.succeed(id), () => Effect.fail(new Missing())) })',
						'const loose = snapshot.width == 1',
						'declare const db: {insert: (table: string) => {values: (row: {id: number}) => void}}',
						'db.insert("user").values({id: 1})',
						'const hasWindow = typeof window !== "undefined"',
						'function unavailable() { return Effect.die(`unused ${names.length}`) }',
						'const stubs = {load: unavailable, save: unavailable}',
						'const route = {component: HomeLayout}',
						'declare function createRoute(options: {validateSearch: (value: unknown) => User}): void',
						'createRoute({validateSearch: Schema.decodeUnknownSync(User)})',
						'const added = Effect.fn("Ledger.added")(function* (value: number) { const ledger = yield* Ledger; return yield* ledger.add(value) })',
						'export {added, hasWindow, route, stubs, DefaultInput, Formatter, Ledger, circle, circles, constants, countdown, counter, counts, curried, annotate, annotateString, decoded, decodedMany, echo, encoded, ensured, flags, depth, identify, isCall, isUser, labels, layers, limits, loadName, loose, mappedOutcome, measure, missing, namespaced, nestedFailure, annotatedName, nickname, noUser, payload, odd, parseWith, ping, readSnapshot, singleName, snapshots, swap, thunks, Walker, transform, tuple, version, versionPatterns, withDefault}'
					],
					'\n'
				)
			})
			assert.deepStrictEqual(customCodes(result.stdout), [
				'@deslop/lint(absence-is-option)',
				'@deslop/lint(absence-is-option)',
				'@deslop/lint(absence-is-option)',
				'@deslop/lint(no-pass-through-name)'
			])
			assert.strictEqual(result.stderr, '')
		})
	)

	testApi.effect(
		'reports runtime typeof and error wording assertions',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'assertions.test.ts': Array.join(
					[
						"import {assert} from '@effect/vitest'",
						"import {Predicate} from 'effect'",
						'',
						'declare const properties: unknown',
						'declare const value: unknown',
						'declare const failure: {message: string}',
						"const isText = typeof value === 'string'",
						"if (typeof properties === 'object') Predicate.isNotNull(properties)",
						"assert.strictEqual(failure.message, 'negative')",
						'export {isText}'
					],
					'\n'
				)
			})
			assert.deepStrictEqual(
				customCodes(result.stdout),
				Array.sort(
					['@deslop/lint(test-assertions)', '@deslop/lint(library-operation)', '@deslop/lint(library-operation)'],
					String.Order
				)
			)
		})
	)

	testApi.effect(
		'leaves rewrites that would change behavior alone',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'behavior.ts': Array.join(
					[
						"import {Array, Effect, MutableRef} from 'effect'",
						"import {owner} from './owner.ts'",
						'',
						'function cell() { return MutableRef.make(0) }',
						'const cells = [cell(), cell()]',
						'function allocate() { return owner.cell }',
						'export const allocations = [allocate(), allocate()]',
						'function matcher() { return /token/gu }',
						'export const patterns = [matcher(), matcher()]',
						'export function parseOwned(value: string) { return owner.parse(value) }',
						'const operations = {normalize: Array.reverse}',
						'const recovered = Effect.gen(function* () { return yield* Effect.option(Effect.fail("missing")) })',
						'export const primitiveFailure = Effect.gen(function* () { return yield* Effect.fail("missing") })',
						'export {cells, operations, recovered}'
					],
					'\n'
				),
				'messages.test.ts':
					"import {assert, it} from '@effect/vitest'\ndeclare const ticket: {message: string}\nit('keeps the trimmed message', () => { assert.strictEqual(ticket.message, 'hello') })",
				'owner.ts':
					"import {MutableRef} from 'effect'\nexport const owner = {get cell() { return MutableRef.make(0) }, parse(value: string) { return this.prefix + value }, prefix: 'id'}"
			})
			// Each call of a one-call body keeps its own call when inlined, so only that report remains.
			assert.deepStrictEqual(customCodes(result.stdout), Array.replicate('@deslop/lint(no-pass-through-name)', 3))
		})
	)

	testApi.effect(
		'reports single-use values, property aliases and native regex checks only where the rewrite keeps behavior',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'inline.ts': Array.join(
					[
						"import {Array, Effect, Predicate, Ref} from 'effect'",
						'',
						'declare const text: string',
						'declare const items: string[]',
						'declare const maybe: string | undefined',
						'declare const flag: boolean',
						'declare const state: Ref.Ref<number>',
						'declare function consume(...values: number[]): number',
						'declare function compute(): string[]',
						'declare const pattern: RegExp',
						'export function inlined() { const size = text.length; return consume(size) }',
						'export function interpolated() { const label = `${text}!`; return consume(label.length) }',
						'export function header() { const listed = compute(); for (const item of listed) consume(item.length) }',
						'export const enclosed = Effect.gen(function* () { const first = yield* Ref.get(state); return yield* Ref.set(state, first) })',
						'export const measured = Effect.gen(function* () { const listed = yield* Effect.succeed(items); return listed.length })',
						'export const keyed = Effect.gen(function* () { const index = yield* Ref.get(state); return items[index] })',
						'export function multiline() {',
						'	const size = Array.reduce(items, 0, (total, item) =>',
						'		total * 2 + item.length)',
						'	return consume(size)',
						'}',
						'export function repeated() { const size = text.length; return Array.map(items, () => consume(size)) }',
						'export function looped() { const size = text.length; for (const item of items) consume(size + item.length) }',
						'export function skipped() { const size = text.length; return flag && consume(size) }',
						'export function later() { const size = text.length; consume(1); return consume(size) }',
						'export function twice() { const size = text.length; return consume(size) + size }',
						'declare const box: {read: () => number; size?: number}',
						'export function snapshot() { const size = box.size; box.size = 2; return consume(size ?? 0) }',
						'export function removed() { const size = box.size; delete box.size; return consume(size ?? 0) }',
						'export function keyedWrite(key: "size") { const size = box.size; box[key] = 2; return consume(size ?? 0) }',
						'export function detachedRead() { const read = box.read; return consume(read()) }',
						'export function literal() { const limit = 42; return consume(limit) }',
						'export const ordered = Effect.gen(function* () { const first = yield* Ref.get(state); return consume((yield* Ref.get(state)) + first) })',
						'export function nested() { const mode = flag ? 1 : 2; return consume(flag ? mode : 0) }',
						'export function condition() { const mode = flag ? 1 : 2; return mode > 0 ? 3 : 4 }',
						'export const literalTest = /x/u.test(text)',
						'export const calledExec = RegExp("x", "u").exec(text)',
						'export const globalExec = /(a)(b)/gu.exec(text)',
						'export const variableTest = pattern.test(text)',
						'export const fallback = Predicate.isUndefined(maybe) ? "none" : maybe',
						'export const predicateFallback = Predicate.isNullish(maybe) ? "none" : maybe',
						'export const choice = consume(1) > 0 ? "some" : "none"',
						'export function aliased(input: string) { const value = input; return consume(value.length) }'
					],
					'\n'
				)
			})
			assert.deepStrictEqual(customCodes(result.stdout), [
				'@deslop/lint(no-native-method-call)',
				'@deslop/lint(no-native-method-call)',
				'@deslop/lint(no-pass-through-name)',
				'@deslop/lint(no-pass-through-name)',
				'@deslop/lint(no-pass-through-name)',
				'@deslop/lint(no-pass-through-name)',
				'@deslop/lint(no-pass-through-name)',
				'@deslop/lint(no-pass-through-name)',
				'@deslop/lint(no-pass-through-name)',
				'@deslop/lint(no-property-alias)',
				'@deslop/lint(no-property-alias)',
				'@deslop/lint(no-property-alias)',
				'@deslop/lint(no-property-alias)',
				'@deslop/lint(no-property-alias)',
				'@deslop/lint(no-property-alias)'
			])
		})
	)

	testApi.effect(
		'fixes dropped causes, empty arrays and renamed imports while leaving native-only violations reported',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource(
				{
					'fixes.ts': Array.join(
						[
							"import {Array, Effect, Option as Maybe, Schema} from 'effect'",
							"class Failed extends Schema.TaggedError<Failed, {readonly brand: unique symbol}>()('Failed', {cause: Schema.Defect(), message: Schema.String}) {}",
							'declare const work: Effect.Effect<number, string>',
							'declare const value: object',
							'declare const maybe: Maybe.Option<string>',
							'declare const socket: {pipe: (target: unknown) => unknown}',
							'export const piped = Effect.succeed(1).pipe(Effect.map(n => n + 2)).pipe(',
							'	Effect.asVoid,',
							')',
							'export const streamed = socket.pipe(value)',
							"export const decoded = Schema.decodeUnknownEffect(Schema.String)(value).pipe(Effect.mapError(() => Failed.make({message: 'bad'})))",
							"export const absent = Effect.mapError(Effect.fromOption(maybe), () => Failed.make({message: 'none'}))",
							'export const named = Effect.mapError(work, error => new Failed({message: error}))',
							"export const caught = Effect.tryPromise({catch: () => Failed.make({message: 'down'}), try: () => fetch('/')})",
							'export const read = (path: string): Effect.Effect<string> => Effect.succeed(path)',
							'export const next = (count: number): number => count + 1',
							'export function shown(panel: string | null) {',
							"	if (panel === null) return ''",
							'	const show = () => panel.length',
							'	return show()',
							'}',
							'export function pick(flag: boolean, other: boolean) {',
							"	return flag ? 'a' : other ? 'b' : 'c'",
							'}',
							"export const label = (done: boolean) => (done ? 'Done' : 'Running')",
							'export const kept = (flag: boolean) => ({value: flag ? 1 : 2})',
							'export const pattern = /a.b/i',
							"export const keyed = 'key' in value",
							'export const empties: string[] = []',
							'export const wrapped = {Maybe}',
							'export const titles = (notes: (typeof Note.Type)[]) => Array.map(notes, note => note.title)',
							"export const Note = Schema.Record(Schema.Literal('title'), Schema.String)"
						],
						'\n'
					),
					// Every fix here would change types or evaluation order, so each stays reported only.
					'kept.ts': Array.join(
						[
							"import {Array, Effect, Schema} from 'effect'",
							"class Narrow extends Schema.TaggedError<Narrow, {readonly brand: unique symbol}>()('Narrow', {cause: Schema.String, message: Schema.String}) {}",
							'declare const loaded: string | undefined',
							'declare function step(): <A>(self: A) => A',
							"if (loaded === undefined) throw new Error('missing')",
							'export const size = () => loaded.length',
							'export const frozen: readonly string[] = []',
							'export const Label = Schema.String',
							'export function shadowed(Label: typeof Schema.Number) {',
							'	const parsed: typeof Label.Type = 1',
							'	return Array.of(parsed)',
							'}',
							'export function labelled(label: typeof Label.Type) {',
							'	return `${label}:`',
							'}',
							'export const ordered = Effect.succeed(2).pipe(Effect.asVoid).pipe(step())',
							"export const narrowed = Effect.mapError(Effect.fail(1), () => Narrow.make({message: 'bad'}))",
							'export const inherited = new RegExp(/a/u)'
						],
						'\n'
					)
				},
				['--fix']
			)
			assert.deepStrictEqual(result.sources, [
				Array.join(
					[
						"import {Array, Effect, Number, Option, Predicate, Schema, Struct, pipe} from 'effect'",
						'',
						"class Failed extends Schema.TaggedError<Failed, {readonly brand: unique symbol}>()('Failed', {",
						'\tcause: Schema.Defect(),',
						'\tmessage: Schema.String',
						'}) {}',
						'declare const work: Effect.Effect<number, string>',
						'declare const value: object',
						'declare const maybe: Option.Option<string>',
						'declare const socket: {pipe: (target: unknown) => unknown}',
						'export const piped = Effect.succeed(1)',
						'	.pipe(Effect.map(n => n + 2))',
						'	.pipe(Effect.asVoid)',
						'export const streamed = socket.pipe(value)',
						'export const decoded = Effect.mapError(Schema.decodeUnknownEffect(Schema.String)(value), cause =>',
						"	Failed.make({cause, message: 'bad'})",
						')',
						'export const absent = pipe(',
						'\tmaybe,',
						'\tEffect.fromOption,',
						"\tEffect.mapError(() => Failed.make({message: 'none'}))",
						')',
						'export const named = Effect.mapError(work, error => new Failed({cause: error, message: error}))',
						"export const caught = Effect.tryPromise({catch: cause => Failed.make({cause, message: 'down'}), try: () => fetch('/')})",
						'export const read = (path: string): Effect.Effect<string> => Effect.succeed(path)',
						'export const next = (count: number): number => Number.increment(count)',
						'export function shown(panel: string | null) {',
						"	if (Predicate.isNull(panel)) return ''",
						'	const show = () => panel.length',
						'	return show()',
						'}',
						'export function pick(flag: boolean, other: boolean) {',
						"	return flag ? 'a' : other ? 'b' : 'c'",
						'}',
						"export const label = (done: boolean) => (done ? 'Done' : 'Running')",
						'export const kept = (flag: boolean) => ({value: flag ? 1 : 2})',
						'export const pattern = /a.b/i',
						"export const keyed = 'key' in value",
						'export const empties = Array.empty<string>()',
						'export const wrapped = {Maybe: Option}',
						"export const titles = (notes: Note[]) => Array.map(notes, Struct.get('title'))",
						'export type Note = typeof Note.Type',
						"export const Note = Schema.Record(Schema.Literal('title'), Schema.String)",
						''
					],
					'\n'
				),
				Array.join(
					[
						"import {Array, Effect, Predicate, Schema} from 'effect'",
						'',
						"class Narrow extends Schema.TaggedError<Narrow, {readonly brand: unique symbol}>()('Narrow', {",
						'\tcause: Schema.String,',
						'\tmessage: Schema.String',
						'}) {}',
						'declare const loaded: string | undefined',
						'declare function step(): <A>(self: A) => A',
						"if (Predicate.isUndefined(loaded)) throw new Error('missing')",
						'export const size = () => loaded.length',
						'export const frozen: readonly string[] = []',
						'export type Label = typeof Label.Type',
						'export const Label = Schema.String',
						'export function shadowed(Label: typeof Schema.Number) {',
						'	const parsed: typeof Label.Type = 1',
						'	return Array.of(parsed)',
						'}',
						'export function labelled(label: Label) {',
						'	return `${label}:`',
						'}',
						'export const ordered = Effect.succeed(2).pipe(Effect.asVoid).pipe(step())',
						"export const narrowed = Effect.mapError(Effect.fail(1), () => Narrow.make({message: 'bad'}))",
						'export const inherited = new RegExp(/a/u)',
						''
					],
					'\n'
				)
			])
			// Native rules keep reporting without the deleted migration fixes; retained custom fixes still converge.
			assert.deepStrictEqual(customCodes(result.stdout), [
				'@deslop/lint(absence-is-option)',
				'@deslop/lint(library-operation)',
				'@deslop/lint(name-by-kind)',
				'@deslop/lint(name-by-kind)',
				'@deslop/lint(no-boolean-parameter)',
				'@deslop/lint(no-boolean-parameter)',
				'@deslop/lint(no-boolean-parameter)',
				'@deslop/lint(no-boolean-parameter)',
				'@deslop/lint(no-pass-through-name)',
				'@deslop/lint(no-pass-through-name)',
				'@deslop/lint(no-pass-through-name)',
				'@deslop/lint(no-pass-through-name)',
				'@deslop/lint(no-pass-through-name)',
				'@deslop/lint(recover-named-failures)',
				'@deslop/lint(value-choice)'
			])
		})
	)

	testApi.effect(
		'reports discarded failures outside their owners',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'controls.test.ts': Array.join(
					[
						"import {Effect} from 'effect'",
						'',
						'declare const load: Effect.Effect<number, string>',
						'export const setup = Effect.orDie(load)'
					],
					'\n'
				),
				'controls.ts': Array.join(
					[
						"import {Effect} from 'effect'",
						'',
						'declare const load: Effect.Effect<number, string>',
						'export const ignored = Effect.ignore(load)',
						'export const causeIgnored = Effect.ignoreCause(load)',
						'export const caught = Effect.tryPromise({catch: cause => cause, try: () => Promise.resolve(1)})',
						'export const crashed = Effect.orDie(load)',
						"export const logged = Effect.ignore(load, {log: 'Warn', message: 'The preview was not kept'})",
						"export const curried = Effect.ignore({'log': 'Warn'})(load)",
						'export const unset = Effect.ignore(load, {log: undefined})',
						"export const overridden = Effect.ignore(load, {log: 'Warn', ...{log: false}})"
					],
					'\n'
				)
			})
			assert.deepStrictEqual(customCodes(result.stdout), [
				'@deslop/lint(effect-call-form)',
				...Array.replicate('@deslop/lint(recover-named-failures)', 6)
			])
		})
	)

	testApi.effect(
		'assigns one owner to a discarded name and combines a retained name’s forms',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'sample.ts': `const helper = 3
export function reservePrice(price: number) { return price + helper }
export function doubledPrice(price: number) { const data = price * 2; return data }
export function depositPrice(price: number) { return price - helper }`
			})
			assert.deepStrictEqual(customCodes(result.stdout), [
				'@deslop/lint(name-by-kind)',
				'@deslop/lint(no-pass-through-name)'
			])
			assert.lengthOf(
				Array.filter(
					result.stdout.diagnostics,
					diagnostic =>
						String.includes(diagnostic.message, 'the module constant HELPER') &&
						String.includes(diagnostic.message, 'the domain value')
				),
				1
			)
		})
	)

	testApi.effect(
		'uses partition for opposite filters and a library maximum',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'sample.ts': `import {Array, Struct} from 'effect'
export function splitNotes(notes: readonly {pinned: boolean}[]) { return {
pinned: Array.filter(notes, Struct.get('pinned')),
other: Array.filter(notes, note => !note.pinned) // reported
} }
export function splitNamed(notes: readonly {pinned: boolean}[]) { return {
pinned: Array.filter(notes, note => note.pinned), // reported
other: Array.filter(notes, item => !item.pinned) // reported
} }
export function maximumOf(values: readonly number[]) { return Array.reduce(values, 0, (highest, value) => Math.max(highest, value)) } // reported`
				}),
				'library-operation'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'replaces field-read callbacks, cast pairs and wrapping flatMaps with Effect functions while keeping inference',
		Effect.fnUntraced(function* () {
			const source = `import {Array, Effect, Option, Order, Record, Result, pipe} from 'effect'
type Note = {readonly amount: number; readonly id: string; readonly pinned: boolean; readonly tags: readonly string[]}
export function cases(notes: readonly Note[], note: Option.Option<Note>, result: Result.Result<Note, string>, loaded: Effect.Effect<Note>, byName: Record<string, Note>) {
return [
Array.map(notes, item => item.id), // reported
pipe(notes, Array.filter(item => item.pinned), Array.map(item => item.id)), // reported
Array.sortWith(notes, item => item.amount, Order.Number), // reported
Option.exists(note, item => item.pinned), // reported
Result.map(result, item => item.id), // reported
Effect.map(loaded, item => item.id), // reported
Record.map(byName, item => item.amount), // reported
Option.flatMap(note, item => Option.fromNullishOr(item.tags[0])), // reported
Array.map(notes, item => [item.id, item.amount] as const), // reported
Record.fromIterableWith(notes, item => [item.id, item]), // reported
Array.sort(notes, Order.mapInput(Order.Number, (item: Note) => item.amount)), // reported
Array.flatten(Array.map(notes, item => [item.amount, item.amount])), // reported
Option.flatten(Option.map(note, item => Option.fromNullishOr(item.tags[0]))), // reported
Array.flatMap(notes, item => [item.amount * 2]), // reported
Option.flatMap(note, item => Option.some(item.amount * 2)), // reported
Result.flatMap(result, item => Result.succeed({total: item.amount})), // reported
Array.map(Array.map(notes, (item: Note) => item.tags), tags => tags.length),
Array.map(notes, (_item, index) => index),
Array.map(notes, item => item.tags[0]),
Array.map(notes, item => [item.id, item]),
Array.flatMap(notes, item => [item.amount, item.amount]),
Option.flatMap(note, item => Option.fromUndefinedOr(item.tags[0])),
Record.fromIterableWith(notes, item => [item.id, item.amount]),
Array.sort(notes, Order.mapInput(Order.Number, (item: Note) => item.amount * 2).pipe(Order.flip))
]
}
export class Counter { readonly #count = 0; counts(counters: readonly Counter[]) { return Array.map(counters, counter => counter.#count) } }`
			const lines = reportedLines(yield* lintSource({'sample.ts': source}), 'library-operation')
			assert.deepStrictEqual(lines.reported, lines.marked)
			const fixed = yield* lintSource({'sample.ts': source}, ['--fix'])
			assert.isTrue(fixed.settled)
			assert.deepStrictEqual(
				Array.filter(
					[
						"Array.map(notes, Struct.get('id'))",
						"Array.sortWith(notes, Struct.get('amount'), Order.Number)",
						"Option.exists(note, Struct.get('pinned'))",
						"Result.map(result, Struct.get('id'))",
						"Effect.map(loaded, Struct.get('id'))",
						"Record.map(byName, Struct.get('amount'))",
						'Option.flatMapNullishOr(note, item => item.tags[0])',
						'Tuple.make(item.id, item.amount)',
						"Record.fromIterableBy(notes, Struct.get('id'))",
						'Array.flatMap(notes, item => [item.amount, item.amount])',
						'Array.map(notes, item => item.amount * 2)',
						'Option.map(note, item => item.amount * 2)',
						'Result.map(result, item => ({total: item.amount}))',
						'Array.map(counters, counter => counter.#count)'
					],
					fragment => !String.includes(fixed.sources[0] ?? '', fragment)
				),
				[]
			)
			assert.isFalse(
				Array.some(fixed.stdout.diagnostics, diagnostic => String.startsWith(diagnostic.code, 'typescript(TS'))
			)
		})
	)

	testApi.effect(
		'requires total production reads while preserving test assertions and all other property restrictions',
		Effect.fnUntraced(function* () {
			const rejected = yield* lintSource(
				{
					'access.ts': `import {Array, Option, Result} from 'effect'
declare const title: Option.Option<string>
declare const answer: Result.Result<string, string>
declare const names: readonly string[]
export const titleText = Option.getOrThrow(title)
export const answerText = Result.getOrThrow(answer)
export const first = Array.getUnsafe(names, 0)
export const nested = Option.getOrNull(title)`
				},
				[],
				{presetOnly: true}
			)
			assert.lengthOf(
				Array.filter(rejected.stdout.diagnostics, diagnostic => diagnostic.code === 'eslint(no-restricted-properties)'),
				4
			)
			const accepted = yield* lintSource(
				{
					'access.test.ts': `import {assert, it} from '@effect/vitest'
import {Array, Option, Result} from 'effect'
it('reads asserted outcomes', () => {
assert.strictEqual(Option.getOrThrow(Option.some('title')), 'title')
assert.strictEqual(Result.getOrThrow(Result.succeed('answer')), 'answer')
assert.strictEqual(Array.getUnsafe(['name'], 0), 'name')
})`
				},
				[],
				{presetOnly: true}
			)
			assert.deepStrictEqual(accepted.stdout.diagnostics, [])
		})
	)

	testApi.effect(
		'rejects guard-then-unwrap for Option checks and uses total combinators',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'reads.ts': `import {Option, String, pipe} from 'effect'
export function some(title: Option.Option<string>) { if (Option.isSome(title)) return Option.getOrThrow(title); return '' } // reported
export function none(title: Option.Option<string>) { if (Option.isNone(title)) return ''; return Option.getOrThrow(title) } // reported
export function exists(title: Option.Option<string>) { if (Option.exists(title, String.isNonEmpty)) return Option.getOrThrow(title); return '' } // reported
export function contains(title: Option.Option<string>) { return Option.contains(title, 'yes') && Option.getOrThrow(title) } // reported
export function unless(title: Option.Option<string>) { if (!Option.exists(title, String.isNonEmpty)) return ''; return Option.getOrThrow(title) } // reported
export function piped(title: Option.Option<string>) { if (Option.isNone(title)) return ''; return pipe(title, Option.getOrThrow, String.capitalize) } // reported
export function mapped(title: Option.Option<string>) { return Option.map(title, String.capitalize) }`
				}),
				'library-operation'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'discriminates typed schema unions without validating model identity',
		Effect.fnUntraced(function* () {
			const rejected = yield* lintSource(
				{
					'tags.ts': `import {Schema} from 'effect'
export type State = typeof State.Type
export const State = Schema.TaggedUnion({Failed: {message: Schema.String}, Ready: {title: Schema.String}})
export function titleOf(state: State) { if (State.guards.Ready(state)) return state.title; return state.message }
export function computed(state: State) { return State['guards']['Ready'](state) }`
				},
				[],
				{presetOnly: true}
			)
			assert.lengthOf(
				Array.filter(
					rejected.stdout.diagnostics,
					diagnostic => diagnostic.code === '@deslop/lint(no-restricted-syntax)'
				),
				2
			)
			const accepted = yield* lintSource(
				{
					'tags.ts': `import {Schema} from 'effect'
export type State = typeof State.Type
export const State = Schema.TaggedUnion({Failed: {message: Schema.String}, Ready: {title: Schema.String}})
export function titleOf(state: State) { if (State.isAnyOf(['Ready'])(state)) return state.title; return state.message }
export function decode(input: unknown) { return Schema.decodeUnknownOption(State)(input) }`
				},
				[],
				{presetOnly: true}
			)
			assert.deepStrictEqual(accepted.stdout.diagnostics, [])
		})
	)

	testApi.effect(
		'decodes a token, secret, password, verifier or session only to Redacted',
		Effect.fnUntraced(function* () {
			const rejected = yield* lintSource(
				{
					'grant.ts': `import {Schema} from 'effect'
export const Grant = Schema.Struct({access_token: Schema.NonEmptyString, clientSecret: Schema.String, code_verifier: Schema.String, scope: Schema.String, session: Schema.OptionFromOptionalKey(Schema.NonEmptyString)})`
				},
				[],
				{presetOnly: true}
			)
			assert.lengthOf(
				Array.filter(
					rejected.stdout.diagnostics,
					diagnostic => diagnostic.code === '@deslop/lint(no-restricted-syntax)'
				),
				4
			)
			const accepted = yield* lintSource(
				{
					'grant.ts': `import {Schema} from 'effect'
export class Grant extends Schema.Class<Grant, {readonly brand: unique symbol}>('Grant')({access_token: Schema.RedactedFromValue(Schema.NonEmptyString), scope: Schema.String, session: Schema.OptionFromOptionalKey(Schema.RedactedFromValue(Schema.NonEmptyString))}) {}`
				},
				[],
				{presetOnly: true}
			)
			assert.deepStrictEqual(accepted.stdout.diagnostics, [])
		})
	)

	testApi.effect(
		'builds SwiftUI modifiers from the Modifier union, never as $type records',
		Effect.fnUntraced(function* () {
			const rejected = yield* lintSource(
				{
					'modifiers.ts': `export const padded = [{$type: 'padding', all: 8}]
export const quoted = [{'$type': 'opacity', value: 0.5}]`
				},
				[],
				{presetOnly: true}
			)
			assert.lengthOf(
				Array.filter(
					rejected.stdout.diagnostics,
					diagnostic => diagnostic.code === '@deslop/lint(no-restricted-syntax)'
				),
				2
			)
			const accepted = yield* lintSource(
				{'modifiers.ts': `export const padded = [Modifier.cases.padding.make({all: Option.some(8)})]`},
				[],
				{presetOnly: true}
			)
			assert.deepStrictEqual(
				Array.filter(
					accepted.stdout.diagnostics,
					diagnostic => diagnostic.code === '@deslop/lint(no-restricted-syntax)'
				),
				[]
			)
		})
	)

	testApi.effect(
		'fetches only through the one deadline that covers the body, while stand-ins still provide a client',
		Effect.fnUntraced(function* () {
			const rejected = yield* lintSource(
				{
					'trains.ts': `import {Effect} from 'effect'
import {HttpClient} from 'effect/http'
export const run = Effect.gen(function* () { const client = yield* HttpClient.HttpClient; return yield* Effect.flatMap(client.get('https://example.test'), response => response.text) })
export const page = Effect.flatMap(HttpClient.get('https://example.test'), response => response.text)`
				},
				[],
				{presetOnly: true}
			)
			assert.lengthOf(
				Array.filter(
					rejected.stdout.diagnostics,
					diagnostic => diagnostic.code === '@deslop/lint(no-restricted-syntax)'
				),
				2
			)
			const accepted = yield* lintSource(
				{
					'trains.ts': `import {Effect, Layer} from 'effect'
import {HttpClient} from 'effect/http'
export const stub = Layer.succeed(HttpClient.HttpClient, HttpClient.make(() => Effect.die('No request expected')))
export const provided = Effect.provideService(Effect.void, HttpClient.HttpClient, HttpClient.make(() => Effect.die('No request expected')))`
				},
				[],
				{presetOnly: true}
			)
			assert.deepStrictEqual(
				Array.filter(
					accepted.stdout.diagnostics,
					diagnostic => diagnostic.code === '@deslop/lint(no-restricted-syntax)'
				),
				[]
			)
		})
	)

	testApi.effect(
		'pairs liveAtom reads with a saved view',
		Effect.fnUntraced(function* () {
			const rejected = yield* lintSource(
				{'reads.ts': `export const items = liveAtom(shell, Client, 'items.watch')`},
				[],
				{presetOnly: true}
			)
			assert.lengthOf(
				Array.filter(
					rejected.stdout.diagnostics,
					diagnostic => diagnostic.code === '@deslop/lint(no-restricted-syntax)'
				),
				1
			)
			const accepted = yield* lintSource(
				{
					'reads.ts': `const items = liveAtom(shell, Client, 'items.watch')
const saved = deviceView(shell, SavedItems, AppRoute, read => read(items))
export const list = saved.read(items, copy => Option.some(copy.items))`
				},
				[],
				{presetOnly: true}
			)
			assert.deepStrictEqual(
				Array.filter(
					accepted.stdout.diagnostics,
					diagnostic => diagnostic.code === '@deslop/lint(no-restricted-syntax)'
				),
				[]
			)
		})
	)

	testApi.effect(
		'keeps labeled tuples without opening object bypasses',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'parameters.ts': Array.join(
					[
						'export type Named = [label: string, count: number]',
						'export type Alias = Named',
						'export function labeled([label, count]: [label: string, count: number]) { return `${label}:${count}` }',
						'export function aliased([label, count]: Alias) { return `${label}:${count}` }',
						'export function positional([first]: string[]) { return first }',
						'export function byRef({ref, ...rest}: {ref: string; name: string}) { return `${ref}:${rest.name}` }',
						'export function Pretend({ref, ...rest}: {ref: string; name: string}) { return `${ref}:${rest.name}` }',
						'for (const {ref, ...rest} of [{ref: "x", name: "y"}]) console.info(ref, rest.name)',
						'export function local(input: {name: string}) { const {name} = input; return name }'
					],
					'\n'
				)
			})
			assert.deepStrictEqual(
				pipe(
					result.stdout.diagnostics,
					Array.filter(diagnostic => diagnostic.code === '@deslop/lint(no-destructured-parameter)'),
					Array.map(diagnostic => diagnostic.labels[0]?.span.line)
				),
				[5, 6, 7, 8, 9]
			)
		})
	)

	testApi.effect(
		'inlines one-line functions read once and keeps one name per export',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'single.ts': Array.join(
					[
						"import {Array} from 'effect'",
						'declare const entries: {tag: string}[]',
						'declare const first: {tag: string}',
						'declare function load(): {tag: string}',
						'function tagLine(entry: {tag: string}) { return `- ${entry.tag}` }',
						'function once(entry: {tag: string}) { return `- ${entry.tag}` }',
						// Inlining would call load() twice.
						'function twice(entry: {tag: string}) { return `${entry.tag}${entry.tag}` }',
						'function shown(entry: {tag: string}) { return `- ${entry.tag}` }',
						'export const lines = Array.map(entries, tagLine)',
						'export const single = once(first)',
						'export const doubled = twice(load())',
						'export const repeated = [shown(first), shown(first)]',
						'export {entries as allEntries}',
						"export {first as 'module.exports'}"
					],
					'\n'
				)
			})
			assert.deepStrictEqual(
				pipe(
					result.stdout.diagnostics,
					Array.filter(diagnostic =>
						Array.contains(['@deslop/lint(no-renamed-import)', '@deslop/lint(no-pass-through-name)'], diagnostic.code)
					),
					Array.map(diagnostic => diagnostic.labels[0]?.span.line)
				),
				[6, 7, 8, 14]
			)
		})
	)

	testApi.effect(
		'reports destructured parameters',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'destructured.ts': Array.join(
					[
						"import {Array} from 'effect'",
						'',
						'const sizes = Array.map([[1, 2]], ([width]) => width)',
						'for (const {length} of ["a"]) consume(length)',
						'const labelOf = ({ref, label}: {label: string; ref: string}) => [ref, label]',
						'declare function consume(value: number): void',
						'export {labelOf, sizes}'
					],
					'\n'
				)
			})
			assert.deepStrictEqual(customCodes(result.stdout), [
				'@deslop/lint(no-destructured-parameter)',
				'@deslop/lint(no-destructured-parameter)',
				'@deslop/lint(no-destructured-parameter)'
			])
		})
	)

	testApi.effect(
		'fixes single-use values and property aliases without changing behavior',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource(
				{
					'fixable.ts': Array.join(
						[
							"import {Context} from 'effect'",
							"import type {Effect} from 'effect'",
							'declare const text: string',
							'declare function consume(...values: unknown[]): number',
							'export class Clock extends Context.Service<Clock, {now: Effect.Effect<number>}>()("Clock") {}',
							'export function sum() {',
							'	const size = text.length + 1',
							'	return consume(size * 2)',
							'}',
							'export function shorthand() {',
							'	const label = consume(text)',
							'	return consume({label})',
							'}',
							'declare const obj: {first: () => number; make: () => {Component: new () => object}; method: () => number; p: number; second: number}',
							'export function detached() {',
							'	const method = obj.method',
							'	return method()',
							'}',
							'export function constructed() {',
							'	const make = obj.make()',
							'	return new make.Component()',
							'}',
							'export function statement() {',
							'	obj.first()',
							'	const values = [obj.p]',
							'	values.slice(1)',
							'}',
							'export function asserted() {',
							'	const method = obj.method',
							'	return method!()',
							'}',
							'export function optional(maybe?: {method: () => number}) {',
							'	const method = maybe?.method',
							'	return method?.()',
							'}',
							'export function pattern() {',
							'	obj.first()',
							'	const matcher = /x/u',
							'	matcher.lastIndex = 1',
							'}',
							'export function named() {',
							'	const Value = class {} satisfies object',
							'	return Value.name',
							'}',
							'export function aliased() {',
							'	const second = obj.second',
							'	return consume(second, second)',
							'}',
							'export function mutated() {',
							'	const second = obj.second',
							'	obj.first()',
							'	return consume(second)',
							'}',
							'export function reordered() {',
							'	const second = obj.second',
							'	return consume(obj.p, second)',
							'}',
							'export function moved() {',
							'	const second = obj.second',
							'	return consume(text, second)',
							'}',
							'declare const other: {p: number}',
							'declare const flag: boolean',
							'export function getter() {',
							'	const second = obj.second',
							'	return consume(other.p, second)',
							'}',
							'export function conditional() {',
							'	const second = obj.second',
							'	return flag && consume(second)',
							'}',
							'export function early() {',
							'	const second = obj.second',
							'	if (flag) return 0',
							'	return consume(second)',
							'}',
							'export function spread() {',
							'	const second = obj.second',
							'	return consume({...other, second})',
							'}'
						],
						'\n'
					)
				},
				['--fix']
			)
			assert.deepStrictEqual(result.sources, [
				Array.join(
					[
						"import {Context} from 'effect'",
						"import type {Effect} from 'effect'",
						'',
						'declare const text: string',
						'declare function consume(...values: unknown[]): number',
						"export class Clock extends Context.Service<Clock, {now: Effect.Effect<number>}>()('Clock') {}",
						'export function sum() {',
						'	return consume((text.length + 1) * 2)',
						'}',
						'export function shorthand() {',
						'	return consume({label: consume(text)})',
						'}',
						'declare const obj: {',
						'	first: () => number',
						'	make: () => {Component: new () => object}',
						'	method: () => number',
						'	p: number',
						'	second: number',
						'}',
						'export function detached() {',
						'	const method = obj.method',
						'	return method()',
						'}',
						'export function constructed() {',
						'	return new (obj.make().Component)()',
						'}',
						'export function statement() {',
						'	obj.first()',
						'',
						'	;[obj.p].slice(1)',
						'}',
						'export function asserted() {',
						'	const method = obj.method',
						'	return method!()',
						'}',
						'export function optional(maybe?: {method: () => number}) {',
						'	const method = maybe?.method',
						'	return method?.()',
						'}',
						'export function pattern() {',
						'	obj.first()',
						'	const matcher = /x/u',
						'	matcher.lastIndex = 1',
						'}',
						'export function named() {',
						'	const Value = class {} satisfies object',
						'	return Value.name',
						'}',
						'export function aliased() {',
						'	const second = obj.second',
						'	return consume(second, second)',
						'}',
						'export function mutated() {',
						'	const second = obj.second',
						'	obj.first()',
						'	return consume(second)',
						'}',
						'export function reordered() {',
						'	const second = obj.second',
						'	return consume(obj.p, second)',
						'}',
						'export function moved() {',
						'	return consume(text, obj.second)',
						'}',
						'declare const other: {p: number}',
						'declare const flag: boolean',
						'export function getter() {',
						'	const second = obj.second',
						'	return consume(other.p, second)',
						'}',
						'export function conditional() {',
						'	const second = obj.second',
						'	return flag && consume(second)',
						'}',
						'export function early() {',
						'	const second = obj.second',
						'	if (flag) return 0',
						'	return consume(second)',
						'}',
						'export function spread() {',
						'	const second = obj.second',
						'	return consume({...other, second})',
						'}',
						''
					],
					'\n'
				)
			])
		})
	)

	testApi.effect(
		'fixes state types, nullish checks, typeof and schema types without changing behavior',
		Effect.fnUntraced(function* () {
			const fixed = yield* lintSource(
				{
					'fixes.ts': Array.join(
						[
							"import {MutableRef, Predicate, Schema, SubscriptionRef} from 'effect'",
							'declare const loose: string | null | undefined',
							'declare const flag: boolean',
							"export const text = MutableRef.make<string>('')",
							'export const enabled = SubscriptionRef.make<boolean>(false)',

							"// The user's record.",
							"export const User = Schema.Record(Schema.Literal('name'), Schema.String)",
							'const Local = Schema.String',
							'export function nameOf(user: typeof User.Type) {',
							'	return `${user.name}:`',
							'}',
							'export const locals = [Local]',
							'export const present = loose !== null && loose !== undefined',
							'export const absent = flag || loose === null || loose === undefined',
							"export function kinds(value: unknown) { return {isText: typeof value === 'string', isWhole: typeof value === 'bigint', notCallable: typeof value !== 'function'} }"
						],
						'\n'
					),
					'guard.ts': Array.join(
						[
							"import {Array} from 'effect'",
							"export function kinds(value: unknown) { return {isText: typeof value === 'string'} }",
							'export const names = Array.empty<string>()'
						],
						'\n'
					),
					'nullish.ts': Array.join(
						[
							"import {pipe} from 'effect'",
							'declare const loose: string | null | undefined',
							'export const present = loose !== null && loose !== undefined',
							'export const piped = pipe(loose)'
						],
						'\n'
					)
				},
				['--fix']
			)
			assert.deepStrictEqual(fixed.sources, [
				Array.join(
					[
						"import {MutableRef, Predicate, Schema, SubscriptionRef} from 'effect'",
						'',
						'declare const loose: string | null | undefined',
						'declare const flag: boolean',
						"export const text = MutableRef.make('')",
						'export const enabled = SubscriptionRef.make(false)',

						'export type User = typeof User.Type',
						"// The user's record.",
						"export const User = Schema.Record(Schema.Literal('name'), Schema.String)",
						'export type Local = typeof Local.Type',
						'export const Local = Schema.String',
						'export function nameOf(user: User) {',
						'	return `${user.name}:`',
						'}',
						'export const locals = [Local]',
						'export const present = Predicate.isNotNullish(loose)',
						'export const absent = flag || Predicate.isNullish(loose)',
						'export function kinds(value: unknown) {',
						'	return {',
						'		isText: Predicate.isString(value),',
						'		isWhole: Predicate.isBigInt(value),',
						'		notCallable: !Predicate.isFunction(value)',
						'	}',
						'}',
						''
					],
					'\n'
				),
				Array.join(
					[
						"import {Array, Predicate} from 'effect'",
						'',
						'export function kinds(value: unknown) {',
						'	return {isText: Predicate.isString(value)}',
						'}',
						'export const names = Array.empty<string>()',
						''
					],
					'\n'
				),
				Array.join(
					[
						"import {Predicate, pipe} from 'effect'",
						'',
						'declare const loose: string | null | undefined',
						'export const present = Predicate.isNotNullish(loose)',
						'export const piped = pipe(loose)',
						''
					],
					'\n'
				)
			])
			const relinted = yield* lintSource({
				'fixes.ts': fixed.sources[0] ?? '',
				'guard.ts': fixed.sources[1] ?? '',
				'nullish.ts': fixed.sources[2] ?? ''
			})
			assert.deepStrictEqual(customCodes(relinted.stdout), [])
		})
	)

	testApi.effect(
		'keeps unsafe nullish checks, typeof checks and conflicting schema types reported after fixing',
		Effect.fnUntraced(function* () {
			const unfixable = yield* lintSource(
				{
					'bare.ts': "declare const value: unknown\nexport const isText = typeof value === 'string'\n",
					'unfixable.ts': Array.join(
						[
							"import {Predicate, Schema} from 'effect'",
							'',
							'declare const box: {size?: number | null}',
							'declare const value: unknown',
							'export const sized = box.size !== null && box.size !== undefined',
							'export const wrapped = (value !== null) && value !== undefined',
							"export const isObject = typeof value === 'object'",
							"export const hasGlobal = typeof value === 'undefined'",
							'export function shadowed(input: unknown, undefined: unknown) { return input !== null && input !== undefined }',
							'export const nullish = Predicate.isNullish(value)',
							'export type Taken = {name: string}',
							'export const Taken = Schema.Struct({name: Schema.String})',
							'export const First = Schema.String, Second = Schema.Number'
						],
						'\n'
					)
				},
				['--fix']
			)
			// unicorn/no-typeof-undefined fixes `typeof value === 'undefined'` first.
			assert.deepStrictEqual(customCodes(unfixable.stdout), [
				'@deslop/lint(library-operation)',
				'@deslop/lint(library-operation)',
				'@deslop/lint(library-operation)',
				'@deslop/lint(library-operation)',
				'@deslop/lint(no-unknown-parameter)',
				'@deslop/lint(schema-class)',
				...Array.replicate('@deslop/lint(schema-type-pair)', 3)
			])
		})
	)

	testApi.effect(
		'names and places module constants, keeps derived types out of variables, and keeps aliases TypeScript narrows',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'values.ts': Array.join(
					[
						"import {Array, Predicate, Schema} from 'effect'",
						'',
						'const LIMIT = 5',
						'const PRIMITIVES: Record<string, string> = {button: "Button"}',
						'const once = 3',
						'const maxSize = 10',
						'const STICKY = /x/gu',
						'const COUNTER = {value: 0}',
						'declare const items: string[]',
						'declare function ready(value: unknown): value is string',
						'declare function isText(value: unknown): value is string',
						'declare function consume(...values: unknown[]): number',
						'declare function load(): Promise<string>',
						'const TRAILING = "late"',
						'type Loaded = Awaited<ReturnType<typeof load>>',
						'export type Exported = Awaited<ReturnType<typeof load>>',
						'export function show(value: Loaded) { return [value, value] }',
						'export const counted = consume(LIMIT, LIMIT, once, maxSize, maxSize, TRAILING, TRAILING, PRIMITIVES.button)',
						'export function narrowed(holder: {image?: string}) { const image = holder.image; if (Predicate.isUndefined(image)) return 0; return Array.map(items, () => image.length) }',
						'export function Detail(props: {note: {image?: string; title: string}}) { const note = props.note; return Predicate.isNotUndefined(note.image) && Array.map(items, () => note.title) }',
						'export function guarded(holder: {image?: string}) { const image = holder.image; if (!ready(image)) return 0; return Array.map(items, () => image.length) }',
						'export function snapshot(box: {value: string}) { const value = box.value; return () => value }',
						'export function advance(text: string) { return STICKY.exec(text)?.index }',
						'export function next() { return ++COUNTER.value }',
						'export function named(holder: {image?: string}) { const image = holder.image; const valid = isText(image); if (!valid) return []; return [valid, Array.map(items, () => image.length)] }',
						'export function curried(holder: {image?: string}) { const image = holder.image; const valid = Schema.is(Schema.String)(image); if (!valid) return []; return [valid, Array.map(items, () => image.length)] }',
						'export function factory(holder: {schema: typeof Schema.String}) { const schema = holder.schema; return Array.map(items, value => Schema.is(schema)(value)) }',
						'type Listed = ReturnType<typeof load>',
						'export type {Listed}'
					],
					'\n'
				)
			})
			assert.deepStrictEqual(customCodes(result.stdout), [
				'@deslop/lint(absence-is-option)',
				'@deslop/lint(name-by-kind)',
				'@deslop/lint(name-by-kind)',
				'@deslop/lint(no-floating-derived-type)',
				'@deslop/lint(no-pass-through-name)',
				'@deslop/lint(no-property-alias)',
				'@deslop/lint(no-property-alias)'
			])
			const fixed = yield* lintSource(
				{
					'annotated.ts': Array.join(
						[
							'const labels: Record<string, string> = {small: "s"}',
							'const minSize = 1',
							'export const sizes = {small: labels.small, tiny: labels.tiny}',
							'export function shadowed(MIN_SIZE: number) { return [minSize, minSize, MIN_SIZE] }'
						],
						'\n'
					),
					'ordered.ts': Array.join(
						[
							'declare const api: {method: (value: string) => string}',
							'declare function make(value: string): string',
							'export function ordered() {',
							'	const output = make(',
							'		"x"',
							'	)',
							'	return api.method(output)',
							'}',
							'export function spread(source: {value: string}) {',
							'	const copy = {',
							'		...source',
							'	}',
							'	return api.method(copy.value)',
							'}'
						],
						'\n'
					),
					'rename.ts': 'const maxSize = 10\nexport const sizes = {maxSize, other: maxSize}',
					'template.ts':
						"const MARK = '$'\nconst LEFT = '{'\nexport function show() { return [`${MARK}{text}`, `$${LEFT}text}`] }"
				},
				['--fix']
			)
			assert.deepStrictEqual(fixed.sources, [
				Array.join(
					[
						"const LABELS: Record<string, string> = {small: 's'}",
						'const minSize = 1',
						'export const sizes = {small: LABELS.small, tiny: LABELS.tiny}',
						'export function shadowed(MIN_SIZE: number) {',
						'	return [minSize, minSize, MIN_SIZE]',
						'}',
						''
					],
					'\n'
				),
				Array.join(
					[
						'declare const api: {method: (value: string) => string}',
						'declare function make(value: string): string',
						'export function ordered() {',
						"	const output = make('x')",
						'	return api.method(output)',
						'}',
						'export function spread(source: {value: string}) {',
						'	const copy = {...source}',
						'	return api.method(copy.value)',
						'}',
						''
					],
					'\n'
				),
				'const MAX_SIZE = 10\nexport const sizes = {maxSize: MAX_SIZE, other: MAX_SIZE}\n',
				'export function show() {\n\treturn [`\\u0024{text}`, `$\\u007btext}`]\n}\n'
			])
		})
	)

	testApi.effect(
		'reports value-derived closed sets',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'closed-sets.ts': Array.join(
					[
						"import {Schema} from 'effect'",
						'',
						'const TABLE = [{kind: "a"}, {kind: "b"}] as const',
						'export type Kind = (typeof TABLE)[number]["kind"]',
						'export type Index = keyof typeof TABLE',
						'export type Letter = typeof Letter.Type',
						'export const Letter = Schema.Literals(["a", "b"])',
						'export type Pair = typeof Letter.literals',
						'export type Field = (typeof Letter.Type)[number]',
						'const OWNER = {table: ["a", "b"]} as const',
						'export type Owned = (typeof OWNER.table)[number]',
						'type Known = Record<string, string>',
						'export type Keyed = Known[(typeof TABLE)[number]["kind"]]',
						'export {OWNER, TABLE}',
						'export type {Known}'
					],
					'\n'
				)
			})
			assert.deepStrictEqual(customCodes(result.stdout), [
				'@deslop/lint(choices-are-schemas)',
				'@deslop/lint(choices-are-schemas)',
				'@deslop/lint(choices-are-schemas)',
				'@deslop/lint(choices-are-schemas)'
			])
		})
	)

	testApi.effect(
		'requires named schemas for literal and shape choices without duplicate ownership',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'choices.ts': Array.join(
					[
						"import {Schema} from 'effect'",
						"export type Phase = 'idle' | 'ready' // reported",
						"export function select(phase: 'idle' | 'ready') { return phase.length } // reported",
						"export type Loading = {_tag: 'Ready'; value: string} | {_tag: 'Failed'; message: string} // reported",
						"export type Nested = {tone: 'good' | 'plain'} | {tone: 'bad' | 'warn'; label: string} // reported",
						"export type Mixed = 'idle' | {failed: string} // reported",
						'export type Priority = 5 | 10 // reported',
						"export type Decision = true | false | 'pending' // reported",
						'export type Missing = string | null | undefined',
						'export type Saved = typeof Saved.Type',
						"export const Saved = Schema.Literals(['draft', 'published'])",
						"function inferred(value: number): 'small' | 'large' { if (value < 2) return 'small'; return 'large' }",
						'export const sizes = [inferred(1), inferred(3)]',
						"export function exported(value: number): 'small' | 'large' { if (value < 2) return 'small'; return 'large' } // reported",
						"export function recursive(value: number): 'small' | 'large' { if (value < 2) return 'small'; return recursive(value - 1) } // reported"
					],
					'\n'
				)
			})
			assert.deepStrictEqual(
				reportedLines(result, 'choices-are-schemas').reported,
				reportedLines(result, 'choices-are-schemas').marked
			)
			assert.lengthOf(
				Array.filter(customCodes(result.stdout), code => code === '@deslop/lint(no-redundant-annotation)'),
				1
			)
		})
	)

	testApi.effect(
		'rejects hand-built tags while accepting schema constructors',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'tags.ts': `import {Match, Schema, pipe} from 'effect'
export type State = typeof State.Type
export const State = Schema.TaggedUnion({Ready: {value: Schema.String}, Failed: {message: Schema.String}})
export const created = State.cases.Ready.make({value: 'yes'})
export const raw = {_tag: 'Ready', value: 'yes'} // reported
export const quoted = {'_tag': 'Ready', value: 'yes'} // reported
export function known(state: State) { return State.isAnyOf(['Ready', 'Failed'])(state) }
export function titleOf(state: State) { return State.match(state, {Ready: readyState => readyState.value, Failed: failedState => failedState.message}) }
export function matched(state: State) { return pipe(Match.value(state), Match.when({_tag: 'Ready', value: 'yes'}, readyState => readyState.value), Match.orElse(failedState => failedState._tag)) } // reported`
				}),
				'choices-are-schemas'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'chooses values with ternaries and rejects Boolean.match, nested choices and actions in a ternary',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'choices.ts': `import {Boolean, Effect, Function} from 'effect'
declare const flag: boolean
declare const other: boolean
declare let count: number
export const label = flag ? 'Done' : 'Running'
export const effect = flag ? Effect.void : Effect.logInfo('waiting')
export const callbacks = flag ? (n: number) => n + 1 : (n: number) => n - 1
export const inside = flag ? [1, 2].map(n => (n > 1 ? n : 0)) : []
export const matched = Boolean.match(flag, {onFalse: () => 1, onTrue: () => 2}) // reported
export const passed = Function.pipe(flag, Boolean.match) // reported
export const direct = flag ? (other ? 1 : 2) : 3 // reported
export const deep = flag ? [other ? 1 : 2] : [] // reported
export const body = flag ? function named() { return 1 } : Function.constant(2) // reported
export const assigned = flag ? (count = 1) : 2 // reported
export const run = Effect.gen(function* () { return flag ? yield* Effect.succeed(1) : 2 }) // reported`
				}),
				'value-choice'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'fixes Boolean.match into a ternary and drops the imports only it read',
		Effect.fnUntraced(function* () {
			const fixed = yield* lintSource(
				{
					'choices.ts': `import {Array, Boolean, Effect, Function, Option, pipe} from 'effect'
declare const flag: boolean
declare const other: boolean
declare const maybe: Option.Option<number>
export const thunks = Boolean.match(flag, {onFalse: () => 'Running', onTrue: () => 'Done'})
export const constants = Boolean.match(flag, {onFalse: Function.constFalse, onTrue: Function.constTrue})
export const negated = Boolean.match(!flag, {onFalse: () => 'Done', onTrue: () => 'Running'})
export const unequal = (count: number) => Boolean.match(count !== 0, {onFalse: Array.empty, onTrue: () => [count]})
export const last = pipe(maybe, Option.map(n => n + 1), Option.isSome, Boolean.match({onFalse: () => 'none', onTrue: () => 'some'}))
export const first = pipe(flag, Boolean.match({onFalse: () => 1, onTrue: () => 2}), n => n + 1)
export const action = Boolean.match(flag, {onFalse: () => Effect.void, onTrue: () => Effect.logInfo('done')})
export const typed = Boolean.match(flag, {onFalse: Array.empty<string>, onTrue: () => ['x']})
export const outer = Boolean.match(flag, {onFalse: Array.empty, onTrue: () => Array.map([1], n => Boolean.match(other, {onFalse: () => n, onTrue: () => n + 1}))})
export const kept = Boolean.match(flag, {onFalse: () => Boolean.match(other, {onFalse: () => maybe, onTrue: () => Option.none()}), onTrue: () => maybe})`
				},
				['--fix']
			)
			assert.isTrue(fixed.settled)
			const lines = String.split(fixed.sources[0] ?? '', '\n')
			for (const expected of [
				"export const thunks = flag ? 'Done' : 'Running'",
				'export const constants = flag',
				"export const negated = flag ? 'Done' : 'Running'",
				'export const unequal = (count: number) => (count === 0 ? Array.empty() : [count])',
				'export const first = pipe(flag ? 2 : 1, n => n + 1)',
				"export const action = flag ? Effect.logInfo('done') : Effect.void",
				"export const typed = flag ? ['x'] : Array.empty<string>()"
			]) {
				assert.include(lines, expected)
			}
			assert.strictEqual(
				Array.countBy(fixed.stdout.diagnostics, diagnostic => diagnostic.code === '@deslop/lint(value-choice)'),
				2
			)
			assert.include(fixed.sources[0] ?? '', 'Boolean.match(other')
			assert.include(fixed.sources[0] ?? '', 'Array.map([1], n => (other ? n + 1 : n))')
			assert.include(fixed.sources[0] ?? '', "\t? 'some'\n\t: 'none'")
			assert.include(lines, "import {Array, Boolean, Effect, Option, pipe} from 'effect'")
			assert.deepStrictEqual(
				(yield* lintSource({'choices.ts': fixed.sources[0] ?? ''}, ['--fix'])).sources,
				fixed.sources
			)
		})
	)

	testApi.effect(
		'tests one tag with Predicate.isTagged and rejects a chain of tag tests',
		Effect.fnUntraced(function* () {
			const source = `import {Schema} from 'effect'
import {Sse} from 'effect/encoding'
export type State = typeof State.Type
export const State = Schema.TaggedUnion({Failed: {reason: Schema.String}, Idle: {}, Ready: {value: Schema.Number}})
export function ready(state: State) { return state._tag === 'Ready' } // reported
export function failed(state?: State) { return 'Ready' !== state?._tag } // reported
export const parser = Sse.makeParser(event => { if (event._tag === 'Event') return event.data; return event.duration }) // reported
export function described(state: State) {
	if (state._tag === 'Failed') return state.reason // reported
	if (state._tag === 'Ready') return 'ready' // reported
	return 'idle'
}
export function nested(state: State) {
	if (state._tag === 'Failed') { return state.reason } else if (state._tag === 'Ready') { return 'ready' } // reported
	return 'idle'
}`
			const lines = reportedLines(yield* lintSource({'tags.ts': source}), 'tag-choice')
			assert.deepStrictEqual(lines.reported, lines.marked)
			const fixed = yield* lintSource({'tags.ts': source}, ['--fix'])
			assert.isTrue(fixed.settled)
			assert.include(fixed.sources[0] ?? '', "return Predicate.isTagged(state, 'Ready')")
			assert.include(fixed.sources[0] ?? '', "return !Predicate.isTagged(state, 'Ready')")
			assert.include(fixed.sources[0] ?? '', "if (Predicate.isTagged(event, 'Event')) return event.data")
			assert.include(fixed.sources[0] ?? '', "import {Predicate, Schema} from 'effect'")
			assert.lengthOf(reportedLines(fixed, 'tag-choice').reported, 3)
		})
	)

	testApi.effect(
		'leaves redundant and duplicate union constituents to the compiler',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'native-unions.ts': `export type Duplicate = 'ready' | 'ready'
export type Wide = 'ready' | string
export type Numeric = 5 | number
export type Unknown = 'ready' | unknown`
			})
			assert.deepStrictEqual(customCodes(result.stdout), [])
			assert.lengthOf(result.stdout.diagnostics, 4)
			assert.isTrue(
				Array.every(result.stdout.diagnostics, diagnostic =>
					Array.contains(
						['typescript(no-duplicate-type-constituents)', 'typescript(no-redundant-type-constituents)'],
						diagnostic.code
					)
				)
			)
		})
	)

	testApi.effect(
		'resolves import bindings through shadowed names',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'bindings.ts': Array.join(
					[
						'function compile(Schema: {decode: (value: string) => string}) {',
						'  return `${Schema.decode("ok")}!`',
						'}',
						'function pipe(value: string, suffix: string) { return value + suffix }',
						'const handlers = {size: (value: string) => pipe(value, "!")}',
						'export const nested = pipe(pipe(pipe(pipe("value", "!"), "!"), "!"), "!")',
						'export {compile, handlers}'
					],
					'\n'
				)
			})
			assert.deepStrictEqual(customCodes(result.stdout), [])
		})
	)

	testApi.effect(
		'reports redundant primitive state types while retaining intentional widening',
		Effect.fnUntraced(function* () {
			const invalidSource = [
				"import {MutableRef, Ref, SubscriptionRef} from 'effect'",
				'',
				'',
				"export const text = MutableRef.make<string>('')",
				'export const count = Ref.make<number>(0)',
				'export const enabled = SubscriptionRef.make<boolean>(false)',
				"export const mismatched = MutableRef.make<number>('')",
				"export const extraArgument = MutableRef.make<string>('', '')",
				"export const extraType = MutableRef.make<string, number>('')",
				'export const widened = MutableRef.make<string | undefined>(undefined)',
				'export const nullable = SubscriptionRef.make<string | null>(null)',
				'export function shadowed(MutableRef: {make: <T>(value: T) => T}, Ref: {make: <T>(value: T) => T}, SubscriptionRef: {make: <T>(value: T) => T}) {',
				'  return [MutableRef.make<string>(""), Ref.make<number>(0), SubscriptionRef.make<boolean>(false)]',
				'}'
			]
			const invalid = yield* lintSource({'state-invalid.ts': Array.join(invalidSource, '\n')})
			assert.strictEqual(invalid.exitCode, ChildProcessSpawner.ExitCode(1))
			assert.deepStrictEqual(
				pipe(
					invalid.stdout.diagnostics,
					Array.filter(diagnostic => diagnostic.code === '@deslop/lint(no-redundant-annotation)'),
					Array.flatMap(Struct.get('labels')),
					Array.map(label => invalidSource[Number.decrement(label.span.line)])
				),
				[
					"export const text = MutableRef.make<string>('')",
					'export const count = Ref.make<number>(0)',
					'export const enabled = SubscriptionRef.make<boolean>(false)'
				]
			)
			const valid = yield* lintSource({
				'state-valid.ts': Array.join(
					[
						"import {MutableRef, Ref, Schema} from 'effect'",
						"import * as EffectModules from 'effect'",
						'',
						'',
						"export const inferred = MutableRef.make('')",
						"export const restricted = MutableRef.make<'idle'>('idle')",
						'export type Phase = typeof Phase.Type',
						'export const Phase = Schema.Literals(["idle", "ready"])',
						"export const union = Ref.make<Phase>('idle')",
						'export const shape = MutableRef.make<{path?: string}>({})',
						'export const items = Ref.make<string[]>([])',
						"export const namespace = EffectModules.MutableRef.make<string>('')",
						'export const unsafe = Ref.makeUnsafe<number>(0)',
						'MutableRef.set(inferred, "changed")'
					],
					'\n'
				)
			})
			assert.deepStrictEqual(customCodes(valid.stdout), ['@deslop/lint(absence-is-option)'])
			assert.strictEqual(valid.stderr, '')
		})
	)

	testApi.effect(
		'reports dropped causes, empty recoveries and barrels',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'barrel.ts': "export {Effect} from 'effect'\nexport * from 'effect/Option'",
				'effects.ts': Array.join(
					[
						"import {Array, Effect, Schema} from 'effect'",
						'',
						'declare function load(id: number): Effect.Effect<number>',
						'declare function download(): Promise<string>',
						'class Failed extends Schema.TaggedError<Failed, {readonly brand: unique symbol}>()("Failed", {cause: Schema.optional(Schema.Defect()), message: Schema.String}) {}',
						'export const dropped = Effect.mapError(load(1), failure => Failed.make({message: "Cannot load"}))',
						'export const tried = Effect.tryPromise({catch: failure => Failed.make({message: "Cannot download"}), try: download})',
						'export const kept = Effect.mapError(load(1), cause => Failed.make({cause, message: "Cannot load"}))',
						'export const spread = Effect.mapError(load(1), failure => Failed.make({...{message: "Cannot load"}}))',
						'export const both = Effect.mapBoth(load(1), {onFailure: failure => Failed.make({message: "Cannot load"}), onSuccess: value => value})',
						'export const bothKept = Effect.mapBoth(load(1), {onFailure: cause => Failed.make({cause, message: "Cannot load"}), onSuccess: value => value})',
						'export const emptied = Effect.orElseSucceed(load(1), () => [])',
						'export const emptyArray = Effect.orElseSucceed(load(1), () => Array.empty<number>())',
						'export const described = Effect.catch(load(1), failure => Effect.succeed(`${failure}`))',
						'export const silenced = Effect.catch(load(1), () => Effect.void)',
						'export const blanked = Effect.catch(load(1), () => Effect.succeed(""))',
						'export const optional = Effect.option(load(1))',
						'export const zero = Effect.orElseSucceed(load(1), () => 0)'
					],
					'\n'
				),
				'reexports.ts': "export {Option} from 'effect'"
			})
			assert.deepStrictEqual(
				Array.filter(customCodes(result.stdout), code =>
					Array.contains(['@deslop/lint(no-barrel-module)', '@deslop/lint(recover-named-failures)'], code)
				),
				Array.map(
					[
						'no-barrel-module',
						'no-barrel-module',
						'no-barrel-module',
						...Array.replicate('recover-named-failures', 10)
					],
					rule => `@deslop/lint(${rule})`
				)
			)
		})
	)

	testApi.effect(
		'keeps recovery independent of display wording',
		Effect.fnUntraced(function* () {
			const source = [
				"import {Effect} from 'effect'",
				'',
				'declare const work: Effect.Effect<void, {message: string; reason: string}>',
				'declare const native: {hasLink: () => Promise<boolean>}',
				'export const infallible = Effect.promise(() => native.hasLink())',
				'export const retry = Effect.retry(work, {while: failure => failure.message === "offline"})',
				'export const catchMessage = Effect.catchIf(work, failure => failure.message !== "offline", () => Effect.void)',
				'export const retryReason = Effect.retry(work, {while: failure => failure.reason === "Offline"})',
				'export const display = Effect.mapError(work, failure => failure.message === "Error" ? "Unavailable" : failure.message)',
				'export const repeatValue = Effect.repeat(Effect.succeed({message: "ready"}), {while: value => value.message === "ready"})'
			]
			const result = yield* lintSource({'boundaries.ts': Array.join(source, '\n')})
			assert.strictEqual(result.stderr, '')
			assert.deepStrictEqual(
				pipe(
					result.stdout.diagnostics,
					Array.filter(diagnostic =>
						Array.contains(
							['@deslop/lint(recover-named-failures)', '@deslop/lint(no-error-message-control-flow)'],
							diagnostic.code
						)
					),
					Array.map(
						diagnostic =>
							String.split(result.sources[0] ?? '', '\n')[Number.decrement(diagnostic.labels[0]?.span.line ?? 0)] ?? ''
					),
					Array.sort(String.Order)
				),
				pipe(
					[5, 6],
					Array.map(index => source[index] ?? ''),
					Array.sort(String.Order)
				)
			)
		})
	)

	testApi.effect(
		'distinguishes kept error causes from absent ones',
		Effect.fnUntraced(function* () {
			const source = [
				"import {Effect, Redacted, Schema} from 'effect'",
				'',
				'class Failed extends Schema.TaggedError<Failed, {readonly brand: unique symbol}>()("Failed", {cause: Schema.Unknown}) {}',
				'class Wrapped extends Schema.TaggedError<Wrapped, {readonly brand: unique symbol}>()("Wrapped", {reason: Failed}) {}',
				'export const missing = Effect.mapError(Effect.fail("failure"), failure => Failed.make({cause: undefined}))',
				'export const nullCause = Effect.mapError(Effect.fail("failure"), failure => Failed.make({"cause": null}))',
				'export const voidCause = Effect.mapError(Effect.fail("failure"), failure => Failed.make({cause: void failure}))',
				'export const kept = Effect.mapError(Effect.fail("failure"), failure => Failed.make({cause: failure}))',
				'export const redacted = Effect.mapError(Effect.fail("failure"), failure => Failed.make({cause: Redacted.make(failure)}))',
				'export const nestedKept = Effect.mapError(Effect.fail("failure"), failure => Wrapped.make({reason: Failed.make({cause: failure})}))',
				'export const nestedDropped = Effect.mapError(Effect.fail("failure"), failure => Wrapped.make({reason: Failed.make({cause: undefined})}))',
				'export function shadowed(undefined: string) { return Effect.mapError(Effect.fail("failure"), failure => Failed.make({cause: undefined})) }'
			]
			const result = yield* lintSource({'precision.ts': Array.join(source, '\n')})
			assert.strictEqual(result.stderr, '')
			assert.deepStrictEqual(
				pipe(
					result.stdout.diagnostics,
					Array.filter(diagnostic => Array.contains(['@deslop/lint(recover-named-failures)'], diagnostic.code)),
					Array.map(
						diagnostic =>
							String.split(result.sources[0] ?? '', '\n')[Number.decrement(diagnostic.labels[0]?.span.line ?? 0)] ?? ''
					),
					Array.sort(String.Order)
				),
				pipe(
					[4, 5, 6, 10, 11],
					Array.map(index => source[index] ?? ''),
					Array.sort(String.Order)
				)
			)
		})
	)

	testApi.effect(
		'fills an optional cause whichever Option schema absence-is-option wrote for it',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource(
				Record.fromIterableWith(['optional', 'OptionFromOptionalKey'], schema => [
					`${schema}.ts`,
					Array.join(
						[
							"import {Effect, Option, Schema} from 'effect'",
							'',
							`class Failed extends Schema.TaggedError<Failed, {readonly brand: unique symbol}>()('Failed', {cause: Schema.${schema}(Schema.Defect()), message: Schema.String}) {}`,
							"export const failure = Effect.mapError(Effect.fail('offline'), () => Failed.make({cause: Option.none(), message: 'down'}))",
							''
						],
						'\n'
					)
				]),
				['--fix']
			)
			assert.deepStrictEqual(
				result.sources,
				Array.map(['OptionFromOptional', 'OptionFromOptionalKey'], schema =>
					Array.join(
						[
							"import {Effect, Option, Schema} from 'effect'",
							'',
							"class Failed extends Schema.TaggedError<Failed, {readonly brand: unique symbol}>()('Failed', {",
							`\tcause: Schema.${schema}(Schema.Defect()),`,
							'\tmessage: Schema.String',
							'}) {}',
							"export const failure = Effect.mapError(Effect.fail('offline'), cause =>",
							"\tFailed.make({cause: Option.some(cause), message: 'down'})",
							')',
							''
						],
						'\n'
					)
				)
			)
		})
	)

	testApi.effect(
		'follows immutable boundary callbacks and schemas without rejecting optionality, validation or encoding',
		Effect.fnUntraced(function* () {
			const source = [
				"import {Array, Effect, Redacted, Schema, pipe} from 'effect'",
				"import {HttpClientRequest, HttpClientResponse, HttpIncomingMessage, HttpServerRequest} from 'effect/http'",
				'',
				'declare const work: Effect.Effect<number[], Error>',
				'declare const source: string',
				'declare const response: HttpClientResponse.HttpClientResponse',
				'declare const native: {hasLink: () => Promise<boolean>}',
				'class BoundaryError extends Schema.TaggedError<BoundaryError, {readonly brand: unique symbol}>()("BoundaryError", {cause: Schema.Unknown}) {}',
				'function empty() { return [] }',
				'const nothing = () => Effect.void',
				'export const badEmpty = Effect.orElseSucceed(work, Array.empty<number>)',
				'export const badNamedEmpty = Effect.orElseSucceed(work, empty)',
				'export const badConstEmpty = Effect.catch(work, nothing)',
				'export const goodOptional = Effect.option(work)',
				'export const badZero = Effect.orElseSucceed(work, () => 0)',
				'export const goodLogged = Effect.ignore(work, {log: "Warn", message: "Cache not read"})',
				'export const badLiteralCause = Effect.mapError(work, cause => BoundaryError.make({cause: "failed"}))',
				'export const badMessageCause = Effect.mapError(work, cause => BoundaryError.make({cause: cause.message}))',
				'declare const metadata: {cause: string}',
				'export const badPropertyCause = Effect.mapError(work, cause => BoundaryError.make({cause: metadata.cause}))',
				'declare const message: string',
				'export const badOuterCause = Effect.mapError(work, cause => BoundaryError.make({cause: message}))',
				'export const badShadowCause = Effect.mapError(work, cause => BoundaryError.make({cause: ((cause: string) => cause)("lost")}))',
				'export const badNoParamCatch = Effect.tryPromise({try: () => native.hasLink(), catch: () => BoundaryError.make({})})',
				'export const goodCause = Effect.mapError(work, cause => BoundaryError.make({cause}))',
				'export const goodRedacted = Effect.mapError(work, cause => BoundaryError.make({cause: Redacted.make(cause)}))',
				'export const goodClassify = Effect.mapError(Effect.fromOption(Schema.decodeUnknownOption(Schema.String)(source)), () => BoundaryError.make({}))',
				'const Json = Schema.fromJsonString(Schema.Unknown)',
				'const alias = Json',
				'export const badJson = Schema.decodeUnknownSync(alias)(source)',
				'export const badResponse = HttpClientResponse.schemaBodyJson(Schema.Unknown)',
				'export const badIncoming = HttpIncomingMessage.schemaBodyJson(Schema.Unknown)',
				'export const badRequest = HttpServerRequest.schemaBodyJson(Schema.Unknown)',
				'export const goodResponse = HttpClientResponse.schemaBodyJson(Schema.Struct({payload: Schema.Unknown}))',
				'export const goodEncoding = Schema.encodeSync(Json)({message})',
				'export const goodRequestEncoding = HttpClientRequest.schemaBodyJson(Schema.Unknown)',
				'export const goodStaged = Schema.decodeUnknownSync(Schema.String)(Schema.decodeUnknownSync(Json)(source))',
				'export const goodSyncPiped = pipe(Schema.decodeUnknownSync(Json)(source),Schema.decodeUnknownSync(Schema.String))',
				'export const goodEffectStaged = pipe(HttpClientResponse.schemaBodyJson(Schema.Unknown)(response), Effect.flatMap(Schema.decodeUnknownEffect(Schema.String)))',
				'export const goodTyped = Effect.tryPromise(token)',
				'export const goodNative = Effect.promise(() => native.hasLink())',
				'export function badParameter(fallback: () => number[]) { return Effect.orElseSucceed(work, fallback) }',
				'export function goodShadow(HttpClientResponse: {schemaBodyJson: (schema: unknown) => unknown}) { return HttpClientResponse.schemaBodyJson(Schema.Unknown) }',
				'const cycleA = cycleB',
				'const cycleB = cycleA',
				'export const badUnknownCycle = Effect.orElseSucceed(work, cycleA)'
			]
			const result = yield* lintSource({'boundary-aliases.ts': Array.join(source, '\n')})
			assert.strictEqual(result.stderr, '')
			assert.deepStrictEqual(
				pipe(
					result.stdout.diagnostics,
					Array.filter(diagnostic =>
						Array.contains(
							['@deslop/lint(recover-named-failures)', '@deslop/lint(no-unvalidated-json-decode)'],
							diagnostic.code
						)
					),
					Array.map(
						diagnostic =>
							String.split(result.sources[0] ?? '', '\n')[Number.decrement(diagnostic.labels[0]?.span.line ?? 0)] ?? ''
					),
					Array.sort(String.Order)
				),
				pipe(
					source,
					Array.filter(
						line => String.startsWith(line, 'export const bad') || String.startsWith(line, 'export function bad')
					),
					Array.sort(String.Order)
				)
			)
		})
	)

	testApi.effect(
		'rejects an empty collector a loop only fills, while keeping loops whose items depend on each other or on effects',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'collectors.ts': Array.join(
					[
						"import {Array, Effect, MutableHashMap, MutableList, Option} from 'effect'",
						'',
						'declare const notes: {id: string; pinned: boolean; tags: string[]}[]',
						'export function tagsOf() {',
						'	const tags: string[] = []',
						'	for (const note of notes) { // reported',
						'		for (const tag of note.tags) tags.push(tag)',
						'	}',
						'	return tags',
						'}',
						'export function pinnedIds() {',
						'	const ids = MutableList.make<string>()',
						'	for (const note of notes) if (note.pinned) MutableList.append(ids, note.id) // reported',
						'	return ids',
						'}',
						'export function byId() {',
						'	const index: Record<string, string[]> = {}',
						'	Array.forEach(notes, note => { index[note.id] = note.tags }) // reported',
						'	return index',
						'}',
						'export function sizes() {',
						'	const counts = MutableHashMap.empty<string, number>()',
						'	for (const note of notes) MutableHashMap.set(counts, note.id, note.tags.length) // reported',
						'	return counts',
						'}',
						'export function apart() {',
						'	const ids: string[] = []',
						"	const label = 'notes'",
						'	for (const note of notes) ids.push(note.id) // reported',
						'	return [label, ...ids]',
						'}',
						'export function readBetween() {',
						'	const ids: string[] = []',
						'	const before = ids.length',
						'	for (const note of notes) ids.push(note.id)',
						'	return [before, ids]',
						'}',
						'export function numbered() {',
						'	const lines: string[] = []',
						'	for (const note of notes) lines.push(`${lines.length}: ${note.id}`)',
						'	return lines',
						'}',
						'export const installed = Effect.gen(function* () {',
						'	const done: string[] = []',
						'	for (const note of notes) done.push(yield* Effect.succeed(note.id))',
						'	return done',
						'})',
						'export const installedPinned = Effect.gen(function* () {',
						'	const done: string[] = []',
						'	for (const note of notes) if (note.pinned) done.push(yield* Effect.succeed(note.id))',
						'	return done',
						'})',
						'export const installedAfterLog = Effect.fn(function* () {',
						'	const done: string[] = []',
						"	Effect.runSync(Effect.log('start'))",
						'	for (const note of notes) done.push(yield* Effect.succeed(note.id))',
						'	return done',
						'})',
						'export const installedNumbered = Effect.fn(function* () {',
						'	const done: string[] = []',
						'	for (const note of notes) done.push(yield* Effect.succeed(`${done.length}: ${note.id}`))',
						'	return done',
						'})',
						'export const installedNamed = Effect.fn(function* () {',
						'	const done: string[] = []',
						"	const prefix = 'note'",
						'	for (const note of notes) done.push(yield* Effect.succeed(`${prefix}: ${note.id}`))',
						'	return done',
						'})',
						'export const installedSome = Effect.gen(function* () {',
						'	const done: string[] = []',
						'	for (const note of notes) done.push(yield* Option.some(note.id))',
						'	return done',
						'})',
						'export function twoGuards() {',
						'	const ids: string[] = []',
						'	for (const note of notes) {',
						'		if (note.pinned) {',
						'			if (note.tags.length > 0) ids.push(note.id)',
						'		}',
						'	}',
						'	return ids',
						'}',
						'export function branched() {',
						'	const ids: string[] = []',
						'	for (const note of notes) {',
						'		if (note.pinned) ids.push(note.id)',
						"		else ids.push('')",
						'	}',
						'	return ids',
						'}',
						'export function logged() {',
						'	const ids: string[] = []',
						'	for (const note of notes) {',
						'		ids.push(note.id)',
						'		Effect.runSync(Effect.log(note.id))',
						'	}',
						'	return ids',
						'}',
						'export function seeded() {',
						"	const ids = ['first']",
						'	for (const note of notes) ids.push(note.id)',
						'	return ids',
						'}'
					],
					'\n'
				)
			})
			const collecting = reportedLines(result, 'no-collecting-loop').reported
			// effecttsgo/for-loop-push-to-for-each alone owns the loop whose one statement pushes a yielded effect.
			const forEach = pipe(
				result.stdout.diagnostics,
				Array.filter(diagnostic => diagnostic.code === 'effecttsgo(for-loop-push-to-for-each)'),
				Array.map(diagnostic => diagnostic.labels[0]?.span.line ?? 0)
			)
			assert.strictEqual(collecting.length, 16)
			assert.strictEqual(forEach.length, 2)
			assert.deepStrictEqual(Array.intersection(forEach, collecting), [])
		})
	)

	testApi.effect(
		'keeps derived-type policy transparent through generic wrappers without banning exported or inline types',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'derived.ts': Array.join(
						[
							"import {Effect, Option} from 'effect'",
							'declare function serve(): Effect.Effect<{web: string}>',
							'type Direct = ReturnType<typeof serve> // reported',
							"type Web = Effect.Success<ReturnType<typeof serve>>['web'] // reported",
							'type Wrapped = Option.Option<Readonly<ReturnType<typeof serve>>> // reported',
							'type Sibling = Record<string, ReturnType<typeof serve>> // reported',
							"export type Public = Effect.Success<ReturnType<typeof serve>>['web']",
							'type Listed = Option.Option<ReturnType<typeof serve>>',
							'export type {Listed}',
							'export function inline(value: Option.Option<ReturnType<typeof serve>>) { return value }',
							'type Domain = Option.Option<{web: string}>',
							'export declare function consume(direct: Direct, web: Web, wrapped: Wrapped, sibling: Sibling, domain: Domain): void'
						],
						'\n'
					)
				}),
				'no-floating-derived-type'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'owns repeated constant-return helpers without changing callback, export or allocation exclusions',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'constants.ts': Array.join(
						[
							'declare function use(...values: unknown[]): void',
							"function repeated() { return 'none' } // reported",
							'use(repeated(), repeated())',
							'function literal() { return `none` } // reported',
							'use(literal(), literal())',
							"export function publicValue() { return 'none' }",
							"function callback() { return 'none' }",
							'use(callback, callback)',
							"async function asynchronous() { return 'none' }",
							'use(asynchronous(), asynchronous())',
							"function* generated() { return 'none' }",
							'use(generated(), generated())',
							"function generic<A>() { return 'none' }",
							'use(generic<string>(), generic<number>())',
							'function allocated() { return {} }',
							'use(allocated(), allocated())',
							'function expression() { return /x/u }',
							'use(expression(), expression())'
						],
						'\n'
					)
				}),
				'no-pass-through-name'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'rejects an is, has, can or should name whose value or return is plainly not a boolean',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'names.ts': Array.join(
						[
							'declare const session: {expiresAt: number}',
							'declare const now: number',
							'declare const items: string[]',
							'export function isExpired() { return session.expiresAt - now } // reported',
							'export function isLate() { return session.expiresAt < now }',
							'export function hasRows(rows: string[]) { if (rows.length === 0) return 0; return rows.length } // reported',
							"export const isReady = 'yes' // reported",
							'export const canEdit = {edit: true} // reported',
							'export const shouldRetry = () => `${now}` // reported',
							'export const hasItems = items.length // reported',
							'export const isOpen = false',
							'export const isUnset = null',
							'export const hasLabel = (label: string) => label.length > 0',
							'export function isInner() { return items.every(() => { return 1 }) }',
							'export function* isGenerated() { yield 1; return 1 }',
							'export const counter = 1 + 2',
							'export function hasText(text: string) { return text.length } // reported',
							'export function hasTuple(tuple: readonly [string]) { return tuple.length } // reported',
							'export function canCount(count: number) { return count } // reported',
							'export function isCallback(callback: () => boolean) { return callback() }',
							'export function isCallable(callback: {(): boolean}) { const isReady = callback; return isReady() }',
							'export function hasFlag(value: {length: boolean}) { return value.length }',
							'export function isNarrowed(value: boolean | number) { if (value === 0) return false; return value }'
						],
						'\n'
					)
				}),
				'name-by-kind'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'rejects a guard repeated after an exit on the same test, unless something between could change it',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'guards.ts': Array.join(
						[
							'declare const order: {total: number}',
							'declare function refresh(): void',
							'declare function check(): boolean',
							'export function discount() {',
							'	if (order.total <= 0) return 0',
							'	const rate = order.total > 100 ? 0.1 : 0.05',
							'	if (order.total <= 0) return 0 // reported',
							'	return order.total * rate',
							'}',
							'export function afterCall() {',
							'	if (order.total <= 0) return 0',
							'	refresh()',
							'	if (order.total <= 0) return 0',
							'	return order.total',
							'}',
							'export function implied() {',
							'	if (order.total <= 0) return 0',
							'	if (order.total < 0) return 1 // reported',
							'	if (-1 >= order.total) return 2 // reported',
							'	if (order.total === 0) return 3 // reported',
							'	return order.total',
							'}',
							'export function differentTest() {',
							'	if (order.total < 0) return 0',
							'	if (order.total <= 0) return 1',
							'	if (order.total < 5) return 2',
							'	if (order.total > 100) return 3',
							'	return order.total',
							'}',
							'export function otherSubject(limit: number) {',
							'	if (order.total <= 0) return 0',
							'	if (limit < 0) return 1',
							'	return order.total',
							'}',
							'export function assigned() {',
							'	if (order.total <= 0) order.total = 1',
							'	if (order.total <= 0) return 0',
							'	return order.total',
							'}',
							'export function withElse() {',
							'	if (order.total <= 0) {',
							'		return 0',
							'	} else {',
							'		order.total = 1',
							'	}',
							'	if (order.total <= 0) return 1',
							'	return 2',
							'}',
							'export function inCallback() {',
							'	if (order.total <= 0) return []',
							'	return [1].map(() => { if (order.total <= 0) return 0; return 1 })',
							'}',
							'export function called() {',
							'	if (check()) return 0',
							'	if (check()) return 1',
							'	return 2',
							'}',
							'export function skipped(items: number[]) {',
							'	for (const item of items) {',
							'		if (item < 0) continue',
							'		if (item < 0) continue // reported',
							'	}',
							'}',
							'export function either(x: number, y: number) {',
							'	if (x === 0 || y === 0) return 0',
							'	if (x === 0) return 1 // reported',
							'	return x + y',
							'}',
							// The compiler narrows a repeated reference check, so typescript/no-unnecessary-condition owns it.
							'export function narrowed(input: {readonly ready: boolean}) {',
							'	if (input.ready) return 1',
							'	if (input.ready) return 2',
							'	return 3',
							'}',
							'export function discount(order: {total: number}) {',
							'	if (order.total <= 0) return 0',
							'	const rate = order.total > 100 ? 0.1 : 0.05',
							'	if (order.total < 0) return 0 // reported',
							'	return order.total * rate',
							'}',
							'export function kept(order: {total: number}) {',
							'	if (order.total <= 0) return 0',
							'	const rate = order.total > 100 ? 0.1 : 0.05',
							'	return order.total * rate',
							'}'
						],
						'\n'
					)
				}),
				'no-repeated-guard'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'rejects a search by key of an unchanged collection once per item, while keeping indexes, pairwise work and other tests',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'searches.ts': Array.join(
						[
							"import {Array, HashMap, Option, pipe} from 'effect'",
							'',
							'type Span = {id: string; serviceId: string}',
							'type Service = {id: string; name: string}',
							'declare const spans: Span[]',
							'declare const services: Service[]',
							'export const attached = Array.map(spans, span => ({',
							'	...span,',
							'	service: Array.findFirst(services, service => service.id === span.serviceId) // reported',
							'}))',
							'export function looped() {',
							'	for (const span of spans) {',
							'		if (Array.some(services, service => service.id === span.serviceId)) return span // reported',
							'	}',
							'	return undefined',
							'}',
							'const byId = HashMap.fromIterable(Array.map(services, service => [service.id, service] as const))',
							'declare const model: {services: Service[]}',
							'export const lookedUp = Array.map(spans, span => Array.findFirstWithIndex(model.services, service => { return span.serviceId === service.id })) // reported',
							'export const reduced = Array.reduce(spans, 0, (total, span) => total + Array.filter(services, service => service.id === span.serviceId).length) // reported',
							'const copied = [...services]',
							'export const copiedSearch = Array.map(spans, span => Array.some(copied, service => service.id === span.serviceId)) // reported',
							'export const indexed = Array.map(spans, span => HashMap.get(byId, span.serviceId))',
							'export const pairwise = Array.filter(spans, span => Array.some(spans, other => other.id === span.serviceId))',
							"export const fixed = Array.map(spans, span => Array.some(services, service => service.name === 'web'))",
							'export const ranged = Array.map(spans, span => Array.filter(services, service => service.id > span.id))',
							'export const once = Option.map(Array.head(spans), span => Array.some(services, service => service.id === span.serviceId))',
							'export const own = Array.map(spans, span => {',
							'	const local = [span]',
							'	return Array.some(local, item => item.id === span.serviceId)',
							'})',
							'export function attachNative(spans: Span[], services: Service[]) {',
							'	return spans.map(span => ({...span, service: services.find(service => service.id === span.serviceId)})) // reported',
							'}',
							'export function attachIndexed(spans: Span[], services: Service[]) {',
							'	const byId = new Map(services.map(service => [service.id, service]))',
							'	return spans.map(span => ({...span, service: byId.get(span.serviceId)}))',
							'}',
							'declare const ids: string[]',
							'declare const label: string',
							'export const curried = Array.map(spans, span => pipe(services, Array.findFirst(service => service.id === span.serviceId))) // reported',
							'export const applied = Array.map(spans, span => Array.findFirst((service: Service) => service.id === span.serviceId)(services)) // reported',
							'export const primitive = Array.filter(spans, span => Array.some(ids, id => id === span.serviceId)) // reported',
							'export const contained = Array.filter(spans, span => Array.contains(ids, span.serviceId)) // reported',
							'export const pipedContained = Array.filter(spans, span => pipe(ids, Array.contains(span.serviceId))) // reported',
							'export const included = spans.filter(span => ids.includes(span.serviceId)) // reported',
							'export const inText = spans.filter(span => label.includes(span.serviceId))',
							"const PROVIDERS = ['web', 'worker'] as const",
							'export const fixedTable = Array.filter(spans, span => Array.some(PROVIDERS, provider => provider === span.serviceId))',
							'declare const trees: {children: Span[]; id: string}[]',
							'export const children = Array.map(trees, tree => Array.findFirst(tree.children, child => child.id === tree.id))'
						],
						'\n'
					)
				}),
				'no-repeated-search'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'rejects hand-written capitalising and padding, and capitalises with String.capitalize',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'helpers.ts': Array.join(
						[
							"import {String} from 'effect'",
							'',
							'declare const word: string',
							'declare const name: string',
							'declare const width: number',
							'export const templated = `${String.toUpperCase(String.slice(0, 1)(word))}${String.slice(1)(word)}` // reported',
							"export const joined = String.toUpperCase(word[0] ?? '') + String.slice(1)(word) // reported",
							'export const native = word.charAt(0).toUpperCase() + word.slice(1) // reported',
							'export const mixed = String.toUpperCase(String.slice(0, 1)(word)) + String.slice(1)(name)',
							'export const local = word.charAt(0).toLocaleUpperCase() + word.slice(1)',
							'export const shouted = String.toUpperCase(word) + String.slice(1)(word)',
							'export const titled = `Dear ${String.toUpperCase(String.slice(0, 1)(word))}${String.slice(1)(word)}`',
							"export const padded = String.repeat(width - word.length)(' ') + word // reported",
							"export const trailing = `${word}${String.repeat(width - String.length(word))('.')}` // reported",
							"export const indented = String.repeat(width)('  ') + word",
							"export const unrelated = String.repeat(width - name.length)(' ') + word"
						],
						'\n'
					)
				}),
				'library-operation'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
			const sums = reportedLines(
				yield* lintSource({
					'sums.ts': Array.join(
						[
							"import {Array, Number, pipe} from 'effect'",
							'',
							'declare const disks: {total: number; used: number}[]',
							'export const used = Array.reduce(disks, 0, (sum, disk) => sum + disk.used) // reported',
							'export const flipped = Array.reduce(disks, 0, (sum, disk) => disk.total + sum) // reported',
							'export const piped = pipe(disks, Array.reduce(0, (sum, disk) => sum + disk.used)) // reported',
							'export const seeded = Array.reduce(disks, 1, (sum, disk) => sum + disk.used)',
							'export const counted = Array.reduce(disks, 0, sum => sum + 1)',
							'export const scaled = Array.reduce(disks, 0, (sum, disk) => sum * 60 + disk.used)',
							'export const doubled = Array.reduce(disks, 0, (sum, disk) => sum + sum + disk.used)',
							'export const largest = Array.reduce(disks, 0, (most, disk) => Number.max(most, disk.used))'
						],
						'\n'
					)
				}),
				'library-operation'
			)
			assert.deepStrictEqual(sums.reported, sums.marked)
			// Running totals kept in a MutableRef.
			const totals = reportedLines(
				yield* lintSource({
					'totals.ts': Array.join(
						[
							"import {Array, Effect, MutableRef, Struct} from 'effect'",
							'',
							'type Note = {tags: string[]; words: number}',
							'export function wordCount(notes: Note[]) {',
							'	const total = MutableRef.make(0)',
							'	for (const note of notes) MutableRef.update(total, count => count + note.words) // reported',
							'	return MutableRef.get(total)',
							'}',
							'export function tagsOf(notes: Note[]) {',
							"	return Array.flatMap(notes, Struct.get('tags'))",
							'}',
							'export function counted(notes: Note[]) {',
							'	const total = MutableRef.make(0)',
							'	Array.forEach(notes, () => {',
							'		MutableRef.update(total, count => 1 + count) // reported',
							'	})',
							'	return MutableRef.get(total)',
							'}',
							'export function seeded(notes: Note[]) {',
							'	const total = MutableRef.make(10)',
							'	for (const note of notes) MutableRef.update(total, count => count + note.words)',
							'	return MutableRef.get(total)',
							'}',
							'export function logged(notes: Note[]) {',
							'	const total = MutableRef.make(0)',
							'	for (const note of notes) {',
							'		MutableRef.update(total, count => count + note.words)',
							'		Effect.runSync(Effect.log(note.words))',
							'	}',
							'	return MutableRef.get(total)',
							'}',
							'export function compounded(notes: Note[]) {',
							'	const total = MutableRef.make(0)',
							'	for (const note of notes) MutableRef.update(total, count => count + count * note.words)',
							'	return MutableRef.get(total)',
							'}'
						],
						'\n'
					)
				}),
				'library-operation'
			)
			assert.deepStrictEqual(totals.reported, totals.marked)
			const fixed = yield* lintSource(
				{
					'imported.ts': Array.join(
						[
							"import {Array, String} from 'effect'",
							'',
							'declare const words: string[]',
							'export const titles = Array.map(words, word => `${String.toUpperCase(String.slice(0, 1)(word))}${String.slice(1)(word)}`)'
						],
						'\n'
					),
					'missing.ts': Array.join(
						[
							"import {Array} from 'effect'",
							'',
							'declare const words: string[]',
							"export const titles = Array.map(words, word => (word[0] ?? '').toUpperCase() + word.substring(1))"
						],
						'\n'
					),
					'summed.ts': Array.join(
						[
							"import {Array} from 'effect'",
							'',
							'declare const disks: {used: number}[]',
							'export const used = Array.reduce(disks, 0, (sum, disk) => sum + disk.used)'
						],
						'\n'
					)
				},
				['--fix']
			)
			assert.deepStrictEqual(fixed.sources, [
				Array.join(
					[
						"import {Array, String} from 'effect'",
						'',
						'declare const words: string[]',
						'export const titles = Array.map(words, word => String.capitalize(word))',
						''
					],
					'\n'
				),
				Array.join(
					[
						"import {Array, String} from 'effect'",
						'',
						'declare const words: string[]',
						'export const titles = Array.map(words, word => String.capitalize(word))',
						''
					],
					'\n'
				),
				Array.join(
					[
						"import {Array, Number, Struct} from 'effect'",
						'',
						'declare const disks: {used: number}[]',
						"export const used = Number.sumAll(Array.map(disks, Struct.get('used')))",
						''
					],
					'\n'
				)
			])
		})
	)

	testApi.effect(
		'rejects sorting or filtering a whole array to read one item or its emptiness, and fixes what findFirst and some say directly',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'picks.ts': Array.join(
						[
							"import {Array, Order, Struct, pipe} from 'effect'",
							'',
							'declare const notes: {pinned: boolean; rank: number}[]',
							'declare const byRank: Order.Order<{pinned: boolean; rank: number}>',
							'export const smallest = Array.head(Array.sort(notes, byRank)) // reported',
							'export const pipedSmallest = pipe(notes, Array.sort(byRank), Array.head) // reported',
							'export const largest = Array.last(Array.sort(notes, byRank))',
							'export const ordered = Array.sort(notes, byRank)',
							"export const firstPinned = Array.head(Array.filter(notes, Struct.get('pinned'))) // reported",
							"export const pipedPinned = pipe(notes, Array.filter(Struct.get('pinned')), Array.head) // reported",
							"export const anyPinned = Array.isArrayNonEmpty(Array.filter(notes, Struct.get('pinned'))) // reported",
							"export const nonePinned = pipe(notes, Array.filter(Struct.get('pinned')), Array.isArrayEmpty) // reported",
							"export const indexed = Array.filter(notes, Struct.get('pinned'))[0] // reported",
							'export const sortedFirst = Array.sort(notes, byRank)[0] // reported',
							"export const hasPinned = Array.some(notes, Struct.get('pinned'))",
							"export const pinned = Array.filter(notes, Struct.get('pinned'))",
							"export const ranks = Array.head(Array.map(notes, Struct.get('rank')))",
							"export const separate = pipe(notes, Array.filter(Struct.get('pinned')), Array.map(Struct.get('rank')), Array.head)"
						],
						'\n'
					)
				}),
				'library-operation'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
			const fixed = yield* lintSource(
				{
					'picks.ts': Array.join(
						[
							"import {Array, Struct, pipe} from 'effect'",
							'',
							'declare const notes: {pinned: boolean; rank: number}[]',
							"export const firstPinned = Array.head(Array.filter(notes, Struct.get('pinned')))",
							"export const pipedPinned = pipe(notes, Array.filter(Struct.get('pinned')), Array.head, Array.isSome)",
							"export const anyPinned = Array.isArrayNonEmpty(Array.filter(notes, Struct.get('pinned')))",
							"export const nonePinned = Array.isReadonlyArrayEmpty(Array.filter(notes, Struct.get('pinned')))",
							"export const pipedNone = pipe(notes, Array.filter(Struct.get('pinned')), Array.isArrayEmpty)"
						],
						'\n'
					)
				},
				['--fix']
			)
			assert.deepStrictEqual(fixed.sources, [
				Array.join(
					[
						"import {Array, Struct, pipe} from 'effect'",
						'',
						'declare const notes: {pinned: boolean; rank: number}[]',
						"export const firstPinned = Array.findFirst(notes, Struct.get('pinned'))",
						"export const pipedPinned = pipe(notes, Array.findFirst(Struct.get('pinned')), Array.isSome)",
						"export const anyPinned = Array.some(notes, Struct.get('pinned'))",
						"export const nonePinned = !Array.some(notes, Struct.get('pinned'))",
						"export const pipedNone = pipe(notes, Array.filter(Struct.get('pinned')), Array.isArrayEmpty)",
						''
					],
					'\n'
				)
			])
		})
	)

	testApi.effect(
		'rejects Option wrap-unwrap indirection but keeps meaningful delimiter and codec conversions',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'conversions.ts': Array.join(
						[
							"import {Array, Option, Schema, String, pipe} from 'effect'",
							'',
							'declare const maybe: string | undefined',
							'declare const tags: string[]',
							'declare const value: {n: number}',
							'declare const Item: Schema.Codec<{n: number}, {n: string}>',
							'declare const Other: Schema.Codec<{n: number}, {n: string}>',
							"export const label = Option.getOrElse(Option.fromUndefinedOr(maybe), () => 'none') // reported",
							"export const piped = pipe(maybe, Option.fromNullishOr, Option.getOrElse(() => 'none')) // reported",
							'export const wrapped = Option.getOrNull(Option.some(maybe)) // reported',
							"export const curried = Option.getOrElse(() => 'none')(Option.fromNullishOr(maybe)) // reported",
							'export const mapped = pipe(Option.fromNullishOr(maybe), Option.map(text => text.length), Option.getOrElse(() => 0)) // reported',
							"export const fallback = maybe ?? 'none'",
							'export const copied = Schema.decodeSync(Item)(Schema.encodeSync(Item)(value))',
							'export const converted = Schema.decodeSync(Other)(Schema.encodeSync(Item)(value))',
							"export const resplit = String.split(Array.join(tags, ','), ',')",
							"export const pipedSplit = pipe(tags, Array.join(','), String.split(','))",
							"export const respaced = String.split(Array.join(tags, ','), ' ')"
						],
						'\n'
					)
				}),
				'no-pass-through-name'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'rejects an assertion of an expression against itself, while keeping calls that may answer differently',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'sessions.test.ts': Array.join(
						[
							"import {assert, it} from '@effect/vitest'",
							'',
							'declare const sessions: {active: boolean; id: string}[]',
							'declare function cleanup(items: {active: boolean; id: string}[]): {active: boolean; id: string}[]',
							"it('keeps active sessions after cleanup', () => {",
							'	const kept = cleanup(sessions)',
							'	assert.deepStrictEqual(kept, kept) // reported',
							'	assert.strictEqual(kept.length, kept.length) // reported',
							'	assert.strictEqual(1, 1) // reported',
							'	assert.deepStrictEqual(cleanup(sessions), cleanup(sessions))',
							'	assert.deepStrictEqual(kept, sessions)',
							"	assert.deepStrictEqual(kept[0]?.id, 'a')",
							'})'
						],
						'\n'
					)
				}),
				'test-assertions'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'reports focused, skipped, conditional and failing tests',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'skips.test.ts': Array.join(
						[
							"import {describe, it} from '@effect/vitest'",
							'',
							"import {Effect, Layer} from 'effect'",
							'',
							"import {it as plainIt} from 'vite-plus/test'",
							'',
							'declare const ci: boolean',
							"it.effect.only('runs alone', () => Effect.void) // reported",
							"it.live.skip('never runs', () => Effect.void) // reported",
							"it.effect('runs', () => Effect.void)",
							"it.layer(Layer.empty)(test => { test.effect.only('runs alone in its layer', () => Effect.void) }) // reported",
							"it.layer(Layer.empty)(check => { check.skip('never runs in its layer', () => Effect.void) }) // reported",
							"it.layer(Layer.empty)(test => { test.skip('never runs in its layer either', () => Effect.void) }) // reported",
							"it.skipIf(ci)('skips on CI', () => {}) // reported",
							"it.effect.runIf(ci)('runs only on CI', () => Effect.void) // reported",
							"it.fails('passes by failing', () => {}) // reported",
							"it('skips through options', {skip: true}, () => {}) // reported",
							"plainIt.skip('a runner import belongs to the native rule', () => {})",
							"describe('runs together', {concurrent: true}, () => { it('runs', () => {}) })"
						],
						'\n'
					)
				}),
				'test-registration'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'keeps per-test timeouts, retries, hang guards and flaky retries out of tests',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'limits.test.ts': Array.join(
						[
							"import {afterAll, beforeEach, describe, flakyTest, it} from '@effect/vitest'",
							'',
							"import {Effect, Layer} from 'effect'",
							'',
							'declare const work: Effect.Effect<void>',
							'const LONG = 60_000',
							'const OPTIONS = {timeout: 5_000}',
							"it.effect('waits long', () => Effect.void, 60_000) // reported",
							"it.effect('waits through a constant', () => Effect.void, LONG) // reported",
							"it.effect('builds its body', Effect.fnUntraced(function* () { yield* work }), 60_000) // reported",
							"it('times out through shared options', OPTIONS, () => {}) // reported",
							'const scenario = () => work',
							"it.effect('names its body', scenario, 60_000) // reported",
							"it.prop('samples', {}, () => true, {fastCheck: {numRuns: 10}})",
							'afterAll(() => {}, 10 * 1000) // reported',
							"it.effect('retries', () => Effect.void, {retry: 3}) // reported",
							"it('times out in options', {timeout: 1_000}, () => {}) // reported",
							"describe('repeats', {repeats: 5}, () => {}) // reported",
							'beforeEach(() => {}, 10_000) // reported',
							"it.layer(Layer.empty, {timeout: 30_000})(test => { test.effect('runs', () => Effect.void) }) // reported",
							"it.effect('guards a hang', () => Effect.timeout(work, '5 seconds')) // reported",
							"it.effect('falls back', () => Effect.timeoutOption(work, '1 second')) // reported",
							"it.effect('is flaky', () => flakyTest(work)) // reported",
							"it.effect('is flaky through it', () => it.flakyTest(work)) // reported",
							"describe('runs together', {concurrent: true}, () => { it.effect('runs', () => work) })",
							'afterAll(() => {})',
							"it.effect.each([1, 2])('runs %d', () => work)"
						],
						'\n'
					)
				}),
				'test-synchronization'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'reports real-clock waits in tests, and TestClock sleeps that nothing in their own case drives',
		Effect.fnUntraced(function* () {
			const drivenLines = reportedLines(
				yield* lintSource({
					'sleeps.test.ts': Array.join(
						[
							"import {it} from '@effect/vitest'",
							"import {setTimeout as wait} from 'node:timers/promises' // reported",
							'',
							"import {Effect, Fiber, Layer, Schedule, pipe} from 'effect'",
							'',
							"import {TestClock} from 'effect/testing'",
							'',
							'declare const work: Effect.Effect<void>',
							'declare const step: number',
							"it.effect('sleeps before it moves the clock', () => Effect.gen(function* () { yield* Effect.sleep('1 second'); yield* TestClock.adjust('1 second') })) // reported",
							"it.effect('delays before it moves the clock', () => Effect.gen(function* () { yield* Effect.delay(work, '1 second'); yield* TestClock.setTime(1000) })) // reported",
							"it.effect('forks the sleep, moves the clock, then joins', () => Effect.gen(function* () { const sleeper = yield* pipe(Effect.sleep('1 second'), Effect.forkChild); yield* TestClock.adjust('1 second'); yield* Fiber.join(sleeper) }))",
							"it.effect('sleeps in a fiber of its own', () => Effect.gen(function* () { yield* Effect.forkChild(Effect.gen(function* () { yield* Effect.sleep('1 second') })); yield* TestClock.adjust('1 second') }))",
							"it.effect('moves time', () => Effect.gen(function* () { yield* Effect.forkChild(Effect.sleep('1 minute')); yield* TestClock.adjust('1 minute') }))",
							"it.effect('sleeps while a forked fiber moves the clock', () => Effect.gen(function* () { const driver = yield* Effect.forkChild(TestClock.adjust('1 second')); yield* Effect.sleep('1 second'); yield* Fiber.join(driver); yield* TestClock.adjust('1 second') }))",
							"it.effect('sleeps no time', () => Effect.gen(function* () { yield* Effect.sleep(0); yield* TestClock.adjust('1 second') }))",
							"it.effect('forks the clock driver after it sleeps', () => Effect.gen(function* () { yield* Effect.sleep('1 second'); yield* Effect.forkChild(TestClock.adjust('1 second')) })) // reported",
							"it.effect('forks a driver that moves the clock too little', () => Effect.gen(function* () { yield* Effect.forkChild(TestClock.adjust('1 millis')); yield* Effect.sleep('1 second'); yield* TestClock.adjust('1 second') })) // reported",
							"it.effect('forks a driver that moves the clock as long', () => Effect.gen(function* () { yield* Effect.forkChild(TestClock.adjust('1000 millis')); yield* Effect.sleep('1 second'); yield* TestClock.adjust('1 second') }))",
							"it.effect('forks only a driver that moves the clock too little', () => Effect.gen(function* () { yield* Effect.forkChild(TestClock.adjust(1)); yield* Effect.sleep(1000) })) // reported",
							"it.effect('forks a driver that moves the clock by nanoseconds', () => Effect.gen(function* () { yield* Effect.forkChild(TestClock.adjust(1n)); yield* Effect.sleep('1 second'); yield* TestClock.adjust('1 second') })) // reported",
							"it.effect('forks a driver whose template length is too little', () => Effect.gen(function* () { yield* Effect.forkChild(TestClock.adjust(`1 millis`)); yield* Effect.sleep(`1 second`); yield* TestClock.adjust('1 second') })) // reported",
							"it.effect('forks a driver of unknown length', () => Effect.gen(function* () { yield* Effect.forkChild(TestClock.adjust(step)); yield* Effect.sleep('1 second'); yield* TestClock.adjust('1 second') }))",
							"it.effect('sleeps for real', () => TestClock.withLive(Effect.sleep('100 millis'))) // reported",
							"it.effect('pipes into the live clock', () => Effect.sleep('100 millis').pipe(TestClock.withLive)) // reported",
							"it.live('sleeps live', () => Effect.sleep('100 millis')) // reported",
							"it.layer(Layer.empty, {excludeTestServices: true})(test => { test.effect('sleeps without test services', () => Effect.delay(work, '1 second')) }) // reported",
							"it('waits a turn', () => new Promise(resolve => setImmediate(resolve))) // reported",
							"it('waits on a timer the compiler reports', () => new Promise(resolve => setTimeout(resolve, 10)))",
							"it('waits through the promise timer', () => wait(10))",
							"it.effect('repeats on the test clock', () => Effect.repeat(work, Schedule.spaced('1 second'))) // reported"
						],
						'\n'
					)
				}),
				'test-synchronization'
			)
			assert.deepStrictEqual(drivenLines.reported, drivenLines.marked)
			const undrivenLines = reportedLines(
				yield* lintSource({
					'undriven.test.ts': Array.join(
						[
							"import {it} from '@effect/vitest'",
							'',
							"import {Effect} from 'effect'",
							'',
							"import {TestClock} from 'effect/testing'",
							'',
							"it.effect('never moves time', () => Effect.sleep('1 second')) // reported",
							"it.effect('sleeps no time and nothing moves time', () => Effect.sleep(0))",
							"it.effect('sleeps zero seconds and nothing moves time', () => Effect.delay(Effect.void, '0 seconds'))",
							"it.effect('sleeps a decimal zero and nothing moves time', () => Effect.sleep('0.0 seconds'))",
							"it.effect('sleeps a template zero and nothing moves time', () => Effect.sleep(`0 seconds`))",
							"it.effect('moves another case time', () => TestClock.adjust('1 second'))",
							"it.effect('times out on the time it moves', () => Effect.gen(function* () { yield* Effect.forkChild(Effect.timeoutOption(Effect.never, '1 second')); yield* TestClock.adjust('1 second') }))",
							"it.effect('guards a hang beside a case that moves time', () => Effect.timeoutOption(Effect.never, '1 second')) // reported",
							"it.effect('runs', () => Effect.void)"
						],
						'\n'
					)
				}),
				'test-synchronization'
			)
			assert.deepStrictEqual(undrivenLines.reported, undrivenLines.marked)
		})
	)

	testApi.effect(
		'reports tests that poll until a condition holds, not fixed repetitions',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'polls.test.ts': Array.join(
						[
							"import {it} from '@effect/vitest'",
							'',
							"import {Effect, Queue, Schedule, pipe} from 'effect'",
							'',
							"import {TestClock} from 'effect/testing'",
							'',
							'declare const ready: Effect.Effect<boolean>',
							'declare function flag(): boolean',
							'declare const events: Queue.Queue<boolean>',
							"it.effect('spins until ready', () => Effect.gen(function* () { while (!(yield* ready)) yield* Effect.sleep('20 millis') })) // reported",
							"it.effect('yields until ready', () => Effect.gen(function* () { while (true) { if (yield* ready) return; yield* Effect.yieldNow } })) // reported",
							"it.effect('repeats until ready', () => Effect.repeat(ready, {schedule: Schedule.spaced('10 millis'), until: done => done})) // reported",
							"it.effect('pipes a repeat', () => Effect.sleep('1 millis').pipe(Effect.andThen(ready), Effect.repeat({until: done => done}))) // reported",
							"it.effect('retries eventually', () => Effect.eventually(ready)) // reported",
							"it.effect('spins on a repeat', () => Effect.repeat(ready, {until: done => done})) // reported",
							"it.effect('spins on a retry', () => Effect.retry(ready, {while: () => true})) // reported",
							'const UNTIL_READY = {until: (done: boolean) => done}',
							"it.effect('spins through shared options', () => Effect.repeat(ready, UNTIL_READY)) // reported",
							"it.effect('takes events until one holds', () => Effect.repeat(Queue.take(events), {until: done => done}))",
							"it('awaits ticks', async () => { while (!flag()) await Promise.resolve() }) // reported",
							"it.effect('moves time a fixed number of times', () => Effect.repeat(TestClock.adjust('1 second'), {times: 30}))",
							"it.effect('steps until it holds', () => Effect.repeat(ready, {times: 9, until: done => done}))",
							"it.effect('yields a fixed number of times', () => Effect.gen(function* () { for (let step = 0; step < 3; step += 1) yield* Effect.yieldNow }))"
						],
						'\n'
					)
				}),
				'test-synchronization'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'retry-policy follows named and composed schedules, bounds stream subscriptions too and requires classification',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'retry.ts': Array.join(
						[
							"import {Effect, Schedule, Stream, pipe} from 'effect'",
							"import {HttpClient} from 'effect/http'",
							'declare const work: Effect.Effect<void, string>',
							'export const blind = Effect.retry(work, {times: 2}) // reported',
							"export const spin = Effect.retry(work, {while: error => error === 'offline'}) // reported",
							'export const forever = Stream.retry(Stream.fromEffect(work), Schedule.forever) // reported',
							"export const finite = Effect.retry(work, {times: 2, while: error => error === 'offline'})",
							"const schedule = Schedule.while(Schedule.spaced('1 second'), metadata => metadata.input === 'offline')",
							'export const supervised = Stream.retry(Stream.fromEffect(work), schedule) // reported',
							"export const composed = Stream.retry(Stream.fromEffect(work), $ => Schedule.while($(Schedule.spaced('1 second')), metadata => metadata.input === 'offline')) // reported",
							"// oxlint-disable-next-line @deslop/lint/retry-policy -- a live subscription reopens for the page's whole life, so its cadence is its bound.",
							"export const live = Stream.retry(Stream.fromEffect(work), $ => Schedule.while($(Schedule.spaced('1 second')), metadata => metadata.input === 'offline'))",
							'export const http = HttpClient.retryTransient({times: 2})',
							'export const unboundedHttp = HttpClient.retryTransient({}) // reported',
							"export const budget = work.pipe(Effect.retry({while: error => error === 'offline'}), Effect.timeout('10 seconds'))",
							"export const directBudget = Effect.timeout(Effect.retry(work, {while: error => error === 'offline'}), '10 seconds')",
							"export const perTry = work.pipe(Effect.timeout('10 seconds'), Effect.retry({while: error => error === 'offline'})) // reported",
							'export function unrelated(Effect: {retry: (options: {times: number}) => void}) { return Effect.retry({times: 2}) }',
							"export const cadence = Effect.retry(work, {schedule: Schedule.spaced('1 second'), while: error => error === 'offline'}) // reported",
							"export const counted = Effect.retry(work, {schedule: Schedule.upTo(Schedule.spaced('1 second'), {times: 3}), while: error => error === 'offline'})",
							"export const limited = Effect.retry(work, {schedule: Schedule.upTo(Schedule.spaced('1 second'), {duration: '1 minute'}), while: error => error === 'offline'})",
							"export const unlimited = Effect.retry(work, {schedule: Schedule.upTo(Schedule.spaced('1 second'), {}), while: error => error === 'offline'}) // reported",
							"export const unsetLimit = Effect.retry(work, {schedule: Schedule.upTo(Schedule.spaced('1 second'), {duration: undefined, times: undefined}), while: error => error === 'offline'}) // reported",
							"export const spreadCount = Effect.retry(work, {...{times: 2}, ...{while: (error: string) => error === 'offline'}})",
							"export const erased = Effect.retry(work, {schedule: Schedule.spaced('1 second'), times: 2, ...{times: undefined}, while: error => error === 'offline'}) // reported",
							"export const unset = Effect.retry(work, {...{times: 2}, times: undefined, while: (error: string) => error === 'offline'}) // reported",
							"export const lasting = Effect.retry(work, {schedule: Schedule.during('1 minute'), while: error => error === 'offline'})",
							"export const anyEnds = Effect.retry(work, {schedule: Schedule.min([Schedule.spaced('1 second'), Schedule.recurs(3)]), while: error => error === 'offline'}) // reported",
							"export const allEnd = Effect.retry(work, {schedule: Schedule.max([Schedule.spaced('1 second'), Schedule.recurs(3)]), while: error => error === 'offline'})",
							"function cadenceFor(ready: boolean) { if (ready) return Schedule.recurs(3); return Schedule.spaced('1 second') }",
							"export const branched = (ready: boolean) => Effect.retry(work, {schedule: cadenceFor(ready), while: error => error === 'offline'}) // reported",
							"const read = Effect.retry(work, {while: error => error === 'offline'})",
							"export const named = [Effect.timeout(read, '1 second'), read.pipe(Effect.as(1), Effect.timeout('1 second'))]",
							"export const pipedSchedule = Effect.retry(work, {schedule: Schedule.spaced('1 second').pipe(Schedule.upTo({times: 3}), Schedule.upTo({duration: '1 minute'})), while: error => error === 'offline'})",
							"export const pipedCadence = Effect.retry(work, {schedule: Schedule.spaced('1 second').pipe(Schedule.upTo({}), Schedule.upTo({})), while: error => error === 'offline'}) // reported"
						],
						'\n'
					)
				}),
				'retry-policy'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'no-wall-clock reports real time read in tests, not the TestClock or fixed instants',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'clock.test.ts': Array.join(
						[
							"import {it} from '@effect/vitest'",
							'',
							"import {Clock, DateTime} from 'effect'",
							'',
							"import {TestClock} from 'effect/testing'",
							'',
							"it('reads the time the compiler reports', () => Date.now())",
							"it('builds today', () => Date()) // reported",
							"it('measures', () => performance.now()) // reported",
							"it('reads hrtime', () => process.hrtime.bigint()) // reported",
							"it.effect('measures the live clock', () => TestClock.withLive(Clock.currentTimeMillis)) // reported",
							"it.effect('reads the live date', () => TestClock.withLive(DateTime.now)) // reported",
							"it.effect('pipes a read into the live clock', () => Clock.currentTimeMillis.pipe(TestClock.withLive)) // reported",
							"it.live('reads the clock live', () => Clock.currentTimeMillis) // reported",
							"it('reads the date anywhere', () => DateTime.nowUnsafe()) // reported",
							"it.effect('reads the test clock', () => Clock.currentTimeMillis)",
							"it('builds a fixed date', () => new Date(0))",
							"it.effect('fixes the instant', () => TestClock.setTime(1_781_870_000_000))"
						],
						'\n'
					)
				}),
				'no-wall-clock'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'no-wall-clock reports reads in Effect and Stream callbacks, not synchronous application code',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'clock.ts': Array.join(
					[
						"import {Clock, DateTime, Effect, Stream} from 'effect'",
						'export const generator = Effect.gen(function* () { return DateTime.nowUnsafe() }) // reported',
						"export const traced = Effect.fn('Clock.traced')(function* () { return Date.now() })",
						'export const untraced = Effect.fnUntraced(function* () { return new Date() })',
						'export const unnamed = Effect.fn(function* () { return DateTime.nowUnsafe() }) // reported',
						'export const synchronous = Effect.sync(() => Date.now())',
						'export const mapped = Effect.map(Clock.currentTimeMillis, () => new Date())',
						'export const curried = Effect.map(() => DateTime.nowUnsafe()) // reported',
						"export const stream = Stream.map(Stream.tick('1 minute'), () => DateTime.toEpochMillis(DateTime.nowUnsafe())) // reported",
						'export const streamFunction = Stream.map(Stream.make(1), function () { return Date.now() })',
						'export const options = Effect.try({try: () => DateTime.nowUnsafe(), catch: String}) // reported',
						'export const computed = Effect["sync"](() => Date.now())',
						'export const clock = Effect.gen(function* () { return yield* Clock.currentTimeMillis })',
						"export const injected = Stream.mapEffect(Stream.tick('1 minute'), () => Clock.currentTimeMillis)",
						'export const fixed = Effect.sync(() => new Date(0))',
						'export const parsed = Effect.sync(() => new Date("2026-01-01"))',
						'export const render = () => DateTime.nowUnsafe()',
						'export function Component() { return Date.now() }',
						'export const onClick = () => new Date()',
						'export const handler = Effect.gen(function* () { return () => DateTime.nowUnsafe() })',
						'export const helper = Effect.gen(function* () { function plain() { return Date.now() }; return plain })',
						'export const ordinaryMap = [1].map(() => DateTime.nowUnsafe())',
						'export function shadow(Date: {now: () => number}) { return Effect.sync(() => Date.now()) }',
						'export function custom(DateTime: {nowUnsafe: () => number}) { return Effect.sync(() => DateTime.nowUnsafe()) }'
					],
					'\n'
				)
			})
			const lines = reportedLines(result, 'no-wall-clock')
			assert.deepStrictEqual(lines.reported, lines.marked)
			assert.isTrue(
				pipe(
					result.stdout.diagnostics,
					Array.filter(diagnostic => diagnostic.code === '@deslop/lint(no-wall-clock)'),
					Array.every(diagnostic => String.includes(diagnostic.message, 'DateTime.now'))
				)
			)
		})
	)

	testApi.effect(
		'typed-id reports an id field held as a plain string, bare or wrapped, except in a schema of old stored rows',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'ids.ts': Array.join(
						[
							"import {Schema} from 'effect'",
							"import {Model} from 'effect/schema'",
							"import {UiSchema} from 'effect/ui'",
							"export const NoteId = Schema.String.pipe(Schema.brand('NoteId'))",
							'export const Note = Schema.Struct({id: Schema.String}) // reported',
							'export const Tagged = Schema.TaggedStruct("Tagged", {noteId: Schema.NonEmptyString}) // reported',
							'export const Listed = Schema.Struct({noteIds: Schema.Array(Schema.String)}) // reported',
							'export const Kept = Schema.Struct({sessionId: Schema.OptionFromNullOr(Schema.String)}) // reported',
							'export class Row extends Model.Class<Row>("Row")({keyId: Model.FieldOption(Schema.String)}) {} // reported',
							'export const Message = UiSchema.TaggedEnum({Pick: {id: Schema.String}}) // reported',
							'export const Event = Schema.TaggedUnion({Opened: {ids: Schema.Array(Schema.Trimmed)}}) // reported',
							"export const Branded = Schema.Struct({id: NoteId, range: Schema.Literals(['day', 'week'])})",
							'export const Named = Schema.Struct({android: Schema.String, paid: Schema.String, title: Schema.String})',
							'export const LegacyNote = Schema.Struct({id: Schema.String})'
						],
						'\n'
					)
				}),
				'typed-id'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'time-as-datetime reports epoch reads outside SQL, Date members, millisecond delays and instant fields held as numbers',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'time.ts': Array.join(
						[
							"import {Clock, DateTime, Duration, Effect, Schedule, Schema, Stream} from 'effect'",
							'export const read = Clock.currentTimeMillis // reported',
							'export const unsafe = Effect.map(Clock.Clock, clock => clock.currentTimeMillisUnsafe()) // reported',
							'export const now = DateTime.now',
							'export const spanTime = Clock.currentTimeNanos',
							"export const parsed = Date.parse('2026-01-01T00:00:00Z') // reported",
							'export const utc = Date.UTC(2026, 0, 1) // reported',
							'export const fixed = DateTime.makeUnsafe(0)',
							'export const slept = Effect.sleep(5000) // reported',
							'export const scaled = Effect.sleep(5 * 1000) // reported',
							'const WAIT = 500',
							'export const delayed = Effect.delay(Effect.void, WAIT) // reported',
							"export const spelled = Effect.sleep('5 seconds')",
							'export const built = Effect.timeout(Effect.void, Duration.seconds(5))',
							'export const backoff = Schedule.exponential(10, 2) // reported',
							"export const factor = Schedule.exponential('10 millis', 2)",
							'export const recurs = Schedule.recurs(3)',
							'export const throttled = Stream.throttle(Stream.make(1), {cost: () => 1, duration: 50, units: 1}) // reported',
							"export const paced = Stream.throttle(Stream.make(1), {cost: () => 1, duration: '50 millis', units: 1})",
							'export const Row = Schema.Struct({createdAt: Schema.Int, count: Schema.Int}) // reported',
							'export const Read = Schema.Struct({readAt: Schema.NullOr(Schema.Int)}) // reported',
							'export const Since = Schema.Struct({since: Schema.Finite}) // reported',
							'export const Kept = Schema.Struct({createdAt: Schema.DateTimeUtcFromMillis, format: Schema.Int})'
						],
						'\n'
					)
				}),
				'time-as-datetime'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'no-unknown-parameter reports a function that sorts failures over unknown, not a decoder of open input',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'failures.ts': Array.join(
						[
							"import {Cause, Predicate, Schema} from 'effect'",
							"import {HttpClientError} from 'effect/http'",
							"export class MissingError extends Schema.TaggedError<MissingError, {readonly brand: unique symbol}>()('MissingError', {status: Schema.Int}) {}",
							'export function named(error: unknown) { return Predicate.hasProperty(error, "message") } // reported',
							'export function guarded(input: unknown) { return HttpClientError.isHttpClientError(input) } // reported',
							'export function classed(input: unknown) { return input instanceof MissingError } // reported',
							'export function schema(input: unknown) { return Schema.is(MissingError)(input) } // reported',
							"export function tagged(input: unknown) { return Predicate.isTagged(input, 'MissingError') } // reported",
							'export function typed(failure: MissingError | Cause.TimeoutError) { return Predicate.isTagged(failure, "MissingError") }',
							'export function element(node: unknown) { return node instanceof HTMLElement ? node : undefined }',
							"export function payload(input: unknown) { return Predicate.hasProperty(input, 'value') }",
							'export function wrapped(cause: unknown) { return new MissingError({cause, status: 0}) }'
						],
						'\n'
					)
				}),
				'no-unknown-parameter'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'time-as-datetime lets a module that binds SQL read Clock.currentTimeMillis, never its unsafe read',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'stored.ts': Array.join(
						[
							"import {Clock, Effect} from 'effect'",
							"import {SqlClient} from 'effect/sql'",
							'export const stamp = Effect.gen(function* () {',
							'	const sql = yield* SqlClient.SqlClient',
							'	const now = yield* Clock.currentTimeMillis',
							'	return yield* sql`UPDATE notes SET seenAt = ${now}`',
							'})',
							'export const unsafe = Effect.map(Clock.Clock, clock => clock.currentTimeMillisUnsafe()) // reported'
						],
						'\n'
					)
				}),
				'time-as-datetime'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'time-as-datetime reports a TestClock advanced by milliseconds',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'time.test.ts': Array.join(
						[
							"import {it} from '@effect/vitest'",
							'',
							"import {Duration} from 'effect'",
							'',
							"import {TestClock} from 'effect/testing'",
							'',
							"it.effect('advances by milliseconds', () => TestClock.adjust(1000)) // reported",
							"it.effect('advances by a duration', () => TestClock.adjust(Duration.seconds(1)))"
						],
						'\n'
					)
				}),
				'time-as-datetime'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'reports Effect tests and per-element callbacks that register tests in a loop',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'loops.test.ts': Array.join(
					[
						"import {describe, it} from '@effect/vitest'",
						'',
						"import {Array, Effect, Layer} from 'effect'",
						'',
						'const cases = [1, 2]',
						'for (const value of cases) it.effect(`runs ${value}`, () => Effect.void) // reported',
						'for (const value of cases) it(`plain ${value}`, () => {})',
						'for (const value of cases) it.concurrent(`concurrent ${value}`, () => {})',
						'Array.makeBy(2, index => it(`made ${index}`, () => {})) // reported',
						'Array.forEach(cases, value => { it(`each ${value}`, () => {}) }) // reported',
						'cases.map(value => describe(`group ${value}`, () => {})) // reported',
						'it.layer(Layer.empty)(test => { for (const value of cases) test.effect(`layer ${value}`, () => Effect.void) }) // reported',
						"it.effect.each(cases)('runs %d', () => Effect.void)",
						"it.effect('loops inside a test', () => Effect.gen(function* () { for (const value of cases) yield* Effect.log(value) }))"
					],
					'\n'
				)
			})
			const lines = reportedLines(result, 'test-registration')
			assert.deepStrictEqual(lines.reported, lines.marked)
			assert.isTrue(
				Array.some(
					result.stdout.diagnostics,
					diagnostic => diagnostic.code === 'vitest(prefer-each)' && diagnostic.labels[0]?.span.line === 7
				)
			)
		})
	)

	testApi.effect(
		'reports DOM test environments set by a pragma or an option',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'dom.test.ts': Array.join(
						[
							// Vitest reads a pragma wherever it appears in this file's text, so the test assembles each one.
							`// ${Array.join(['@vitest', 'environment'], '-')} jsdom // reported`,
							"import {it} from '@effect/vitest'",
							'',
							`/** ${Array.join(['@jest', 'environment'], '-')} happy-dom */ // reported`,
							`export const pragma = '${Array.join(['@vitest', 'environment'], '-')} node' // reported`,
							"export const config = {test: {environment: 'jsdom'}} // reported",
							"export const happy = {test: {environment: 'happy-dom'}} // reported",
							"export const node = {test: {environment: 'node'}}",
							"it('runs', () => {})"
						],
						'\n'
					)
				}),
				'test-boundaries'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'rejects transport, rendering, storage inspection and module mocks in logic tests',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'boundaries.test.ts': Array.join(
						[
							"import {assert, it} from '@effect/vitest'",
							"import {View} from 'effect/ui' // reported",
							"import {HttpClient} from 'effect/http'",
							"import {HttpRouter} from 'effect/http' // reported",
							"import {RpcServer} from 'effect/rpc' // reported",
							"import {SqlClient} from 'effect/sql' // reported",
							"import {McpServer} from 'effect/ai/McpServer' // reported",
							"import {Atom, AtomRegistry, Tracer} from 'effect'",
							"import {RpcClient} from 'effect/rpc'",
							"import {vi} from '@effect/vitest' // reported",
							"import {createServer} from 'node:http' // reported",
							"import {ChildProcess} from 'effect/process'",
							"import {handlers} from './handlers.ts' // reported",
							"import {view} from './view.ts' // reported",
							"import {iphone} from './iphone.ts' // reported",
							"import {web} from './web.ts' // reported",
							"import {rowsOf} from './page.ts'",
							"import {McpServer as mcp} from 'effect/ai' // reported",
							"import {RpcServer as server} from 'effect/rpc/RpcServer' // reported",
							"import * as V from '@effect/vitest' // reported",
							"import {NodeHttpClient, NodeHttpServer} from '@effect/platform-node' // reported",
							"import {'NodeHttpClient' as literalClient} from '@effect/platform-node' // reported",
							"import {HttpClient as clientModule} from 'effect/http/HttpClient' // reported",
							"import {it as subtest} from 'vite-plus/test/utils' // reported",
							"import {fake} from './__mocks__/service.ts' // reported",
							"import {lookup} from 'node:dns' // reported",
							"import {createSocket} from 'node:dgram' // reported",
							"import {connect} from 'node:tls' // reported",
							"import {Worker} from 'node:worker_threads' // reported",
							"import {request as h2} from 'node:http2' // reported",
							"import {runInContext} from 'node:vm' // reported",
							'declare const fs: {readFileString: (path: string) => string}',
							"export const source = fs.readFileString('src/service.ts') // reported",
							"export const request = new Request('https://example.com') // reported",
							"export const response = new Response('ok') // reported",
							'export const json = Response.json({answer: 42}) // reported',
							"export const deferred = import('./service.ts') // reported",
							"it('computes the charge', () => assert.strictEqual(handlers.charge(2), 4))",
							'export {Atom, AtomRegistry, ChildProcess, HttpClient, HttpRouter, McpServer, RpcClient, RpcServer, SqlClient, Tracer, createServer, View, vi, view}'
						],
						'\n'
					)
				}),
				'test-boundaries'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'rejects historical scenarios and absence assertions',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'history.test.ts': Array.join(
					[
						"import {assert, it} from '@effect/vitest'",
						'declare function answer(): string',
						"it('no longer sends the removed field', () => assert.strictEqual(answer(), 'ok')) // reported",
						"it('fixes issue #123', () => assert.strictEqual(answer(), 'ok')) // reported",
						"it('drops removed devices', () => assert.strictEqual(answer(), 'ok'))",
						"it('answers callers', () => { assert.notInclude(answer(), 'old') })",
						"it('answers another caller', () => { assert.notMatch(answer(), /old/u) })",
						"it('answers callers with a literal', () => assert.strictEqual(answer(), 'ok'))",
						"it(`no longer sends ${answer()}`, () => assert.strictEqual(answer(), 'ok')) // reported",
						"const TITLE = 'legacy field'",
						"it(TITLE, () => assert.strictEqual(answer(), 'ok')) // reported"
					],
					'\n'
				)
			})
			const lines = reportedLines(result, 'test-registration')
			assert.deepStrictEqual(lines.reported, lines.marked)
			assert.deepStrictEqual(reportedLines(result, 'test-assertions').reported, [7, 8])
		})
	)

	testApi.effect(
		'accepts plain observable outcomes under the whole preset',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'quota.test.ts': Array.join(
					[
						"import {assert, it} from '@effect/vitest'",
						'',
						'declare function permits(amount: number): boolean',
						'',
						"it('has no credit above the quota', () => {",
						'  assert.isFalse(permits(11))',
						'})'
					],
					'\n'
				),
				'service.test.ts': Array.join(
					[
						"import {assert, it} from '@effect/vitest'",
						'',
						"import {Context, Effect, Fiber, Layer} from 'effect'",
						'',
						"import {TestClock} from 'effect/testing'",
						'',
						"class Bank extends Context.Service<Bank, {readonly balance: Effect.Effect<number>}>()('service.test/Bank') {}",
						'declare function spend(amount: number): Effect.Effect<number, never, Bank>',
						'declare function expires(): Effect.Effect<boolean>',
						'',
						'it.layer(Layer.mock(Bank, {balance: Effect.succeed(10)}))(test => {',
						"  test.effect('caps spending at the available balance', Effect.fnUntraced(function* () {",
						'    assert.strictEqual(yield* spend(11), 10)',
						'  }))',
						'})',
						'',
						"it.effect('expires at the deadline', Effect.fnUntraced(function* () {",
						'  const expiry = yield* Effect.forkChild(expires())',
						"  yield* TestClock.adjust('1 minute')",
						'  assert.isTrue(yield* Fiber.join(expiry))',
						'}))'
					],
					'\n'
				)
			})
			assert.deepStrictEqual(result.stdout.diagnostics, [])
			assert.strictEqual(result.exitCode, 0)
		})
	)

	testApi.effect(
		'checks helper imports and keeps every test inside its boundary, whatever its file, unless a reasoned disable names the edge case',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'packages/runtime/src/server/tables.test.ts': Array.join(
					[
						"import {SqlClient} from 'effect/sql' // reported",
						'// oxlint-disable-next-line @deslop/lint/test-boundaries -- this test reads the rows a migration rewrote',
						"import {SqlSchema} from 'effect/sql'",
						"export const models = import.meta.glob('src/schema.ts') // reported",
						'declare const fs: {readFileString: (path: string) => string}',
						"export const source = fs.readFileString('src/service.ts') // reported",
						"export const request = new Request('https://example.com') // reported",
						'export const reply = Response.json({}) // reported',
						'export {SqlClient, SqlSchema}'
					],
					'\n'
				),
				'support.ts':
					"import {assert} from '@effect/vitest' // reported\nimport {it} from 'vitest' // reported\nimport {test} from 'vite-plus/test/extra' // reported\nexport {assert, it, test}"
			})
			assert.strictEqual(
				Array.countBy(result.stdout.diagnostics, diagnostic => diagnostic.code === '@deslop/lint(test-boundaries)'),
				8
			)
		})
	)

	testApi.effect(
		'asserts failures by stable identity and runs each assertion once',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'failure.test.ts': Array.join(
					[
						"import {assert, it} from '@effect/vitest'",
						"import {Effect, Schedule, pipe} from 'effect'",
						'declare const error: Error',
						"const WORDING = 'offline'",
						'const description = error.message',
						'assert.strictEqual(description, WORDING) // reported',
						'assert.strictEqual(String(error), WORDING) // reported',
						'assert.strictEqual(error.toString(), WORDING) // reported',
						'const check = Effect.sync(() => assert.instanceOf(error, Error))',
						"it.effect('asserts a failure', () => Effect.retry(check, {times: 3}))",
						"it.effect('asserts on a recurring schedule', () => pipe(check, Effect.schedule(Schedule.recurs(3))))"
					],
					'\n'
				)
			})
			assert.strictEqual(
				Array.countBy(result.stdout.diagnostics, diagnostic => diagnostic.code === '@deslop/lint(test-assertions)'),
				3
			)
			assert.strictEqual(
				Array.countBy(
					result.stdout.diagnostics,
					diagnostic => diagnostic.code === '@deslop/lint(test-synchronization)'
				),
				2
			)
		})
	)

	testApi.effect(
		'keeps package APIs, global classes and Effect services out of native method calls',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource({
				'receivers.ts': Array.join(
					[
						"import {Array, Context, Effect} from 'effect'",
						"import {z} from 'zod'",
						'',
						'declare const path: {posix: {join: (...parts: string[]) => string}; join: (...parts: string[]) => string}',
						'class Groups extends Context.Service<Groups, {replace: (id: string) => Effect.Effect<void>}>()("Groups") {}',
						'export const joined = path.posix.join("a", "b")',
						'export const bytes = Buffer.concat([])',
						'export const trimmed = z.string().trim()',
						'export const replaced = Effect.gen(function* () { const groups = yield* Groups; return yield* groups.replace("a") })',
						'export const listed = Array.map(["a"], value => value).join(",")',
						'export const first = path.join("a").at(0)',
						'export const keys = Object.keys({a: 1})',
						'declare const pending: Effect.Effect<string[]>',
						'export const mapped = Effect.gen(function* () { const values = yield* pending; return values.map(value => value) })'
					],
					'\n'
				)
			})
			assert.deepStrictEqual(
				pipe(
					result.stdout.diagnostics,
					Array.filter(diagnostic => diagnostic.code === '@deslop/lint(no-native-method-call)'),
					Array.map(diagnostic => diagnostic.labels[0]?.span.line)
				),
				// String, mapped array and record methods belong to the Effect compiler's preferEffectString, preferEffectArray and preferEffectRecord.
				[]
			)
		})
	)

	testApi.effect(
		'partitions proven string receivers from residual native array methods',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'strings.ts': Array.join(
						[
							'declare const text: string',
							'declare const items: string[]',
							'declare const mixed: string | string[]',
							'export const stringSlice = text.slice(1)',
							'export const stringAt = text.at(0)',
							'export const literal = "abc".slice(1)',
							'export const template = `abc`.at(0)',
							'const word = "abc"',
							'export const alias = word.slice(1)',
							'export const arraySlice = items.slice(1) // reported',
							'export const arrayAt = items.at(0) // reported',
							'export const arrayLiteral = ["abc"].slice(1) // reported',
							'export const union = mixed.slice(1) // reported'
						],
						'\n'
					)
				}),
				'no-native-method-call'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'passes generators to Effect.fnUntraced where a callback returns Effect.gen and its parameters keep their types',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource(
				{
					'callbacks.ts': Array.join(
						[
							"import {Array, Effect} from 'effect'",
							'',
							'declare function run<A>(make: (id: string) => Effect.Effect<A>): Effect.Effect<A>',
							'export const thunk = Effect.suspend(() => Effect.gen(function* () { return 1 }))',
							'export const typed = run((id: string) => Effect.gen(function* () { return id }))',
							'export const block = run(function (id: string) { return Effect.gen(function* () { return id }) })',
							'export const contextual = run(id => Effect.gen(function* () { return id }))',
							'export const named = (id: string) => Effect.gen(function* () { return id })',
							'export const property = {load: (id: string) => Effect.gen(function* () { return id })}',
							'export const piped = run((id: string) => Effect.map(Effect.gen(function* () { return id }), Array.of))',
							'export const counted = run((id: string) => Effect.gen(function* () { return `${id}${arguments.length}` }))'
						],
						'\n'
					)
				},
				['--fix']
			)
			assert.deepStrictEqual(result.sources, [
				Array.join(
					[
						"import {Array, Effect} from 'effect'",
						'',
						'declare function run<A>(make: (id: string) => Effect.Effect<A>): Effect.Effect<A>',
						'export const thunk = Effect.suspend(',
						'\tEffect.fnUntraced(function* () {',
						'\t\treturn 1',
						'\t})',
						')',
						'export const typed = run(',
						'\tEffect.fnUntraced(function* (id: string) {',
						'\t\treturn id',
						'\t})',
						')',
						'export const block = run(',
						'\tEffect.fnUntraced(function* (id: string) {',
						'\t\treturn id',
						'\t})',
						')',
						'export const contextual = run(id =>',
						'\tEffect.gen(function* () {',
						'\t\treturn id',
						'\t})',
						')',
						'export const named = (id: string) =>',
						'\tEffect.gen(function* () {',
						'\t\treturn id',
						'\t})',
						'export const property = {',
						'\tload: (id: string) =>',
						'\t\tEffect.gen(function* () {',
						'\t\t\treturn id',
						'\t\t})',
						'}',
						'export const piped = run((id: string) =>',
						'\tEffect.map(',
						'\t\tEffect.gen(function* () {',
						'\t\t\treturn id',
						'\t\t}),',
						'\t\tArray.of',
						'\t)',
						')',
						'export const counted = run((id: string) =>',
						'\tEffect.gen(function* () {',
						'\t\treturn `${id}${arguments.length}`',
						'\t})',
						')',
						''
					],
					'\n'
				)
			])
		})
	)

	testApi.effect(
		'types an absent value as Option in every file, keeps the JSON shape of a type named …Encoded, and decodes absence into Option everywhere',
		Effect.fnUntraced(function* () {
			const internal = Array.join(
				[
					"import {Option, Schema} from 'effect'",
					'',
					"export type Absent = Schema.Undefined['Type'] // reported",
					'export type Note = {readonly title: Option.Option<string>; readonly pinned: boolean}',
					'export type Draft = {readonly title?: string} // reported',
					'export type Loose = {readonly title: string | undefined} // reported',
					'export type Empty = {readonly title: string | null} // reported',
					'export type Missing = {readonly title: string | Absent} // reported',
					'export type Loosened<T> = {[K in keyof T]?: T[K]} // reported',
					'export type Tightened<T> = {[K in keyof T]-?: T[K]}',
					'export type Pair = [first: string, second?: string] // reported',
					'export function titled(title?: string) { return title } // reported',
					'export class Holder { readonly title?: string } // reported',
					'export const Field = Schema.Struct({title: Schema.optionalKey(Schema.String)}) // reported',
					'export const Nullable = Schema.Struct({title: Schema.optional(Schema.NullOr(Schema.String))}) // reported',
					'export const Decoded = Schema.Struct({title: Schema.OptionFromOptionalKey(Schema.String)})',
					'export type RowOptions = {readonly tint?: string; readonly onTap?: () => void}',
					'export type PaneOptions = RowOptions & {readonly wide?: boolean}',
					'export function row(title: string, options: RowOptions) { return [title, options.tint] }',
					'export function chip(options: {readonly size?: number} = {}) { return options.size }',
					'export type Draw = (options: {readonly size?: number}) => number',
					'export type Row = {readonly tint?: string} // reported',
					'export type Nested = (options: {readonly item: {readonly size?: number}}) => number // reported',
					'export function flagged(open?: boolean) { return open } // reported',
					'export type Model = {readonly open?: boolean} // reported',
					'declare const process: {readonly env: {readonly APP_URL?: string}}',
					"declare module 'outside' { export function read(key?: string): string | undefined }",
					'declare type SecureStore = {readonly getItemAsync: (key: string) => PromiseLike<string | null>; readonly writeSession: (secret?: string) => void}',
					'export declare type StoredFile = {readonly lastModified: number | null; readonly create: (options?: {intermediates: boolean}) => void}',
					'export const store = (secure: SecureStore) => secure.getItemAsync',
					'export const origin = process.env.APP_URL',
					'export const Keyed = Schema.Struct({title: Schema.optionalKey(Schema.NullOr(Schema.String))}) // reported',
					'export const Frame = Schema.UndefinedOr(Schema.String) // reported'
				],
				'\n'
			)
			const wire = Array.join(
				[
					"import {Schema} from 'effect'",
					'',
					'export type NoteEncoded = {readonly title?: string; readonly note: string | undefined; readonly body: string | null}',
					'export interface PageEncoded { readonly title?: string; readonly notes?: readonly NoteEncoded[] }',
					'export type Wire = {readonly title?: string} // reported',
					'export function encoded(title?: string) { return title } // reported',
					'export const Field = Schema.Struct({title: Schema.optionalKey(Schema.String)}) // reported',
					'export const Decoded = Schema.Struct({title: Schema.OptionFromOptionalKey(Schema.String)})'
				],
				'\n'
			)
			const inputs = {
				'apps/notes/src/contracts.ts': wire,
				'apps/notes/src/feature/contract.ts': wire,
				'apps/notes/src/feature/screen.ts': internal,
				'apps/notes/src/feature/shared.ts': wire
			}
			const result = yield* lintSource(inputs)
			const diagnostics = Array.filter(
				result.stdout.diagnostics,
				diagnostic => diagnostic.code === '@deslop/lint(absence-is-option)'
			)
			assert.deepStrictEqual(
				pipe(locations(Record.keys(inputs), diagnostics), Array.dedupe, Array.sort(String.Order)),
				Array.sort(markedLocations(Record.keys(inputs), result.sources), String.Order)
			)
			assert.includeMembers(Array.map(diagnostics, Struct.get('message')), [
				'Decode it with Schema.OptionFromOptionalKey(…), so the decoded value is an Option.',
				'Decode it with Schema.OptionFromOptionalNullOr(…), so the decoded value is an Option.',
				'Decode it with Schema.OptionFromNullOr(…) inside the key, so the decoded value is an Option.',
				'Decode it with Schema.OptionFromUndefinedOr(…), so the decoded value is an Option.',
				'Make the flag a required boolean; `?:` marks only a key a caller may omit from a parameter’s options object (inline, or a type named …Options).'
			])
		})
	)

	testApi.effect(
		'decodes absence into the Option schema with the same encoded side',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource(
				{
					'apps/notes/src/feature/contract.ts': Array.join(
						[
							"import {Schema} from 'effect'",
							'',
							'export type Note = typeof Note.Type',
							'export const Note = Schema.Struct({',
							'\ta: Schema.optionalKey(Schema.String),',
							'\tb: Schema.optional(Schema.String),',
							'\tc: Schema.UndefinedOr(Schema.String),',
							'\td: Schema.NullOr(Schema.String),',
							'\te: Schema.NullishOr(Schema.String),',
							'\tf: Schema.optional(Schema.NullOr(Schema.String)),',
							'\tg: Schema.optionalKey(Schema.NullishOr(Schema.String)),',
							'\th: Schema.optionalKey(Schema.UndefinedOr(Schema.String)),',
							'\ti: Schema.optionalKey(Schema.NullOr(Schema.String))',
							'})',
							''
						],
						'\n'
					)
				},
				['--fix']
			)
			assert.deepStrictEqual(result.sources, [
				Array.join(
					[
						"import {Schema} from 'effect'",
						'',
						'export type Note = typeof Note.Type',
						'export const Note = Schema.Struct({',
						'\ta: Schema.OptionFromOptionalKey(Schema.String),',
						'\tb: Schema.OptionFromOptional(Schema.String),',
						'\tc: Schema.OptionFromUndefinedOr(Schema.String),',
						'\td: Schema.OptionFromNullOr(Schema.String),',
						'\te: Schema.OptionFromNullishOr(Schema.String),',
						'\tf: Schema.OptionFromOptionalNullOr(Schema.String),',
						'\tg: Schema.OptionFromOptionalNullOr(Schema.String),',
						'\th: Schema.OptionFromOptional(Schema.String),',
						'\ti: Schema.optionalKey(Schema.NullOr(Schema.String))',
						'})',
						''
					],
					'\n'
				)
			])
		})
	)

	testApi.effect(
		'returns early on None in a generator instead of matching the Option',
		Effect.fnUntraced(function* () {
			const lines = reportedLines(
				yield* lintSource({
					'reads.ts': Array.join(
						[
							"import {Array, Effect, Option} from 'effect'",
							'',
							'declare const answer: {readonly body: Option.Option<string>}',
							'declare function load(id: string): Effect.Effect<Option.Option<number>>',
							"export const named = Effect.fn('Reads.named')(function* (name: Option.Option<string>) {",
							"	return yield* Option.match(name, {onNone: () => Effect.succeed('none'), onSome: value => Effect.succeed({value})}) // reported",
							'})',
							"export const logged = Effect.fn('Reads.logged')(function* (name: Option.Option<string>) {",
							'	yield* Option.match(name, {onNone: () => Effect.void, onSome: Effect.logInfo}) // reported',
							'	return 1',
							'})',
							"export const kept = Effect.fn('Reads.kept')(function* (name: Option.Option<string>) {",
							'	const length = yield* Option.match(name, {onNone: () => Effect.succeed(0), onSome: value => Effect.succeed(value.length)})',
							'	yield* Option.match(name, {onNone: () => Effect.logInfo("none"), onSome: Effect.logInfo})',
							'	return length',
							'})',
							"export const nested = Effect.fn('Reads.nested')(function* (name: Option.Option<string>) {",
							'	return yield* Option.match(name, {onNone: () => Effect.succeed(0), onSome: Effect.fnUntraced(function* (value) { return value.length })}) // reported',
							'})',
							"export const shadowed = Effect.fn('Reads.shadowed')(function* (id: string) {",
							'	return yield* Option.match(yield* load(id), {onNone: () => Effect.succeed(0), onSome: id => Effect.succeed(id + 1)}) // reported',
							'})',
							"export const captured = Effect.fn('Reads.captured')(function* () {",
							'	return Option.match(answer.body, {onNone: () => [], onSome: text => Array.map([1], () => text)}) // reported',
							'})',
							'export function plain(name: Option.Option<string>) {',
							'	return Option.match(name, {onNone: () => 0, onSome: value => value.length})',
							'}'
						],
						'\n'
					)
				}),
				'option-early-return'
			)
			assert.deepStrictEqual(lines.reported, lines.marked)
		})
	)

	testApi.effect(
		'rewrites a returned or yielded Option match into an early return and a narrowed value',
		Effect.fnUntraced(function* () {
			const result = yield* lintSource(
				{
					'reads.ts': Array.join(
						[
							"import {Effect, Option} from 'effect'",
							'',
							'declare const answer: {readonly body: Option.Option<string>}',
							'declare function load(id: string): Effect.Effect<Option.Option<number>>',
							'declare function missing(): number',
							"export const named = Effect.fn('Reads.named')(function* (name: Option.Option<string>) {",
							"	return yield* Option.match(name, {onNone: () => Effect.succeed('none'), onSome: value => Effect.succeed({value})})",
							'})',
							"export const body = Effect.fn('Reads.body')(function* () {",
							'	return Option.match(answer.body, {onNone: () => missing(), onSome: text => text.length})',
							'})',
							"export const counted = Effect.fn('Reads.counted')(function* (id: string) {",
							'	return yield* Option.match(yield* load(id), {onNone: () => Effect.succeed(0), onSome: count => Effect.succeed(count + 1)})',
							'})',
							"export const logged = Effect.fn('Reads.logged')(function* (name: Option.Option<string>) {",
							'	yield* Option.match(name, {onNone: () => Effect.void, onSome: Effect.logInfo})',
							'	return 1',
							'})'
						],
						'\n'
					)
				},
				['--fix']
			)
			assert.deepStrictEqual(result.sources, [
				Array.join(
					[
						"import {Effect, Option} from 'effect'",
						'',
						'declare const answer: {readonly body: Option.Option<string>}',
						'declare function load(id: string): Effect.Effect<Option.Option<number>>',
						'declare function missing(): number',
						"export const named = Effect.fn('Reads.named')(function* (name: Option.Option<string>) {",
						"\tif (Option.isNone(name)) return yield* Effect.succeed('none')",
						'\treturn yield* Effect.succeed({value: name.value})',
						'})',
						"export const body = Effect.fn('Reads.body')(function* () {",
						'\tif (Option.isNone(answer.body)) return missing()',
						'\treturn answer.body.value.length',
						'})',
						"export const counted = Effect.fn('Reads.counted')(function* (id: string) {",
						'\tconst count = yield* load(id)',
						'\tif (Option.isNone(count)) return yield* Effect.succeed(0)',
						'\treturn yield* Effect.succeed(count.value + 1)',
						'})',
						"export const logged = Effect.fn('Reads.logged')(function* (name: Option.Option<string>) {",
						'\tif (Option.isSome(name)) yield* Effect.logInfo(name.value)',
						'\treturn 1',
						'})',
						''
					],
					'\n'
				)
			])
		})
	)
})
