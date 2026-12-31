import {Array, Duration, Option, Predicate, Schema, String, pipe} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {
	among,
	ancestors,
	called,
	consumer,
	globalOf,
	importOf,
	isFunction,
	lastOf,
	matches,
	nameOf,
	optionOf,
	pipeline,
	propertyName,
	resolve,
	rootOf,
	running,
	spelled,
	steps,
	textOf,
	variableOf,
	within
} from '#lib/node.ts'
import type {Slot} from '#lib/node.ts'
import {rule} from '#lib/rule.ts'

const OUTSIDE =
	'Test our logic through plain values or service answers. Use assert from @effect/vitest and a Layer.mock stand-in for outside services; prove screens in the browser and protocol wiring through traces.'
// What a test may not import: the modules by name, and the names in them. The client modules left out stand in for an outside service, building canned answers and recording calls.
const FORBIDDEN = [
	[
		/^(?:effect\/ui(?:\/|$)|@testing-library\/|jsdom$|happy-dom$|@vitest\/|vitest(?:\/|$)|vite-plus\/test(?:\/|$)|(?:node:)?(?:fs|https?|net|child_process|sqlite|dgram|dns|tls|http2|worker_threads|vm)(?:\/|$)|@modelcontextprotocol\/|@effect\/(?:rpc|sql(?:\/|$))|effect\/(?:ai\/Mcp|Tracer|(?:http|rpc)\/|sql\/|reactivity\/Atom(?:Registry)?$)|@effect\/platform-node\/(?:NodeHttp|Undici)|@deslop\/components\/web\/page$)/u,
		/^/u
	],
	[/(?:^|\/)(?:(?:handlers|contracts|iphone|web|view)\.ts$|__mocks__(?:\/|$))/u, /^/u],
	[/^effect\/ai$/u, /^Mcp(?:Client|Server)$/u],
	[
		/^effect\/http$/u,
		/^(?!(?:FetchHttpClient|Headers|HttpClient(?:Error|Request|Response)?|HttpServerResponse|UrlParams)$)/u
	],
	[/^effect\/sql$/u, /^(?!SqlClient$)/u],
	[/^effect\/rpc$/u, /^(?!(?:RpcClient(?:Error)?|RpcSerialization)$)/u],
	[/^effect\/process$/u, /^(?!ChildProcess(?:Spawner)?$)/u],
	[/^@effect\/vitest$/u, /^(?:\*|expect|vi|vitest)$/u],
	[/^@effect\/platform-node$/u, /^(?:\*|NodeHttp)/u]
] as const
const UNFINISHED = 'Run every test: remove this .only, .skip, .skipIf, .runIf or .fails before committing.'
const POLLS =
	'This test polls until a condition holds, which passes or fails with the scheduler and the load: await the Deferred, Latch, Queue, Stream element or Machine.waitFor that marks the milestone.'
const LIMIT =
	'Use the project timeout only; await a milestone or advance TestClock instead of per-test limits, hang guards or flaky retries.'
const REAL_TIME =
	'This test reads the real time, so its result depends on when and how fast it runs: use a fixed instant with TestClock.setTime, and Clock or DateTime under it.effect.'

const TEST = /\.test\.ts$/u
const NOT_TEST = /(?<!\.test\.ts)$/u

function isTestImport(context: Context, root: ESTree.Node) {
	const imported = importOf(context, root)
	return (
		Predicate.isNotUndefined(imported) &&
		matches(/^(?:@effect\/vitest|vitest|vite-plus\/test)$/u)(imported.source) &&
		matches(/^(?:describe|flakyTest|it|layer|suite|test|(?:after|before)(?:All|Each))$/u)(imported.name)
	)
}

// The dotted name of a test registration, such as `it.effect.each`; empty for a call of anything else. It starts from the test runner's own names, or from what a layer hands its tests, as in `it.layer(Live)(test => …)`.
function registration(context: Context, node: ESTree.Node): string {
	const root = rootOf(node) ?? node
	const definition = variableOf(context, root)?.defs[0]
	return (definition?.type === 'Parameter' &&
		definition.node.parent?.type === 'CallExpression' &&
		definition.node.parent.callee !== definition.node &&
		matches(/\blayer\b/u)(registration(context, definition.node.parent.callee))) ||
		isTestImport(context, root)
		? nameOf(node)
		: ''
}

function registers(context: Context, node: ESTree.Node): node is ESTree.CallExpression {
	return node.type === 'CallExpression' && String.isNonEmpty(registration(context, node.callee))
}

// Whether a node runs on the real clock rather than the TestClock that `it.effect` provides.
function onRealClock(context: Context, node: ESTree.Node) {
	return Array.some(ancestors(node), around => {
		if (around.type !== 'CallExpression') return false
		if (Array.some([around.callee, ...around.arguments], part => nameOf(part) === 'TestClock.withLive')) return true
		const options = around.callee.type === 'CallExpression' ? around.callee.arguments : []
		return (
			matches(/\.live\b/u)(registration(context, around.callee)) ||
			(registers(context, around) &&
				Array.some(options, option => {
					const excluded = optionOf(context, option, 'excludeTestServices')
					return excluded?.type === 'Literal' && excluded.value === true
				}))
		)
	})
}

const FAILURE = matches(/(?:^|\.)(?:e|err|error|failure|cause|exception)$|Error$/iu)

// A failure by its name, or by the Effect.flip that gave the name its value.
function isFailure(context: Context, node: Slot) {
	const value = Predicate.isNullish(node) ? undefined : resolve(context, node)
	const flipped = value?.type === 'YieldExpression' ? lastOf(steps(value.argument)) : undefined
	return FAILURE(nameOf(node)) || flipped?.name === 'Effect.flip'
}

// The error whose wording a value reads: `error.message`, `error.toString()` or `String(error)`.
function wordingOf(value: ESTree.Node) {
	if (value.type === 'MemberExpression') return propertyName(value) === 'message' ? value.object : undefined
	if (value.type !== 'CallExpression') return undefined
	if (called(value) === 'String') return value.arguments[0]
	return value.callee.type === 'MemberExpression' && propertyName(value.callee) === 'toString'
		? value.callee.object
		: undefined
}

const WORK = matches(
	/^(?:Assignment|Await|Call|Class|Import|New|TaggedTemplate|Update|Yield|Function|ArrowFunction)Expression$/u
)

export const testAssertions = rule([
	{
		message:
			"Assert the failure's class or stable payload, such as assert.instanceOf(error, NotesError), not its message wording.",
		selector: 'CallExpression[callee.object.name="assert"][arguments.length>1]',
		when: (node, context) => {
			const [actual, expected] = node.type === 'CallExpression' ? node.arguments : []
			return (
				importOf(context, rootOf(node) ?? node)?.source === '@effect/vitest' &&
				Predicate.isNotUndefined(actual) &&
				Predicate.isNotUndefined(expected) &&
				matches(/Literal$/u)(resolve(context, expected).type) &&
				isFailure(context, wordingOf(resolve(context, actual)))
			)
		}
	},
	{
		message:
			'Assert the current rule through the answer a caller receives; delete checks for removed code or superseded behavior.',
		selector:
			'CallExpression[callee.object.name="assert"][callee.property.name=/^not(?:Include(?:Deep)?(?:Members)?|Match|(?:Nested|Own)?Property)$/]'
	},
	{
		message: 'Compare the answer with an independent expected value, not the same expression on both sides.',
		selector: 'CallExpression[callee.object.name="assert"][arguments.length>1]',
		when: (node, context) => {
			const [actual, expected] = node.type === 'CallExpression' ? node.arguments : []
			return (
				Predicate.isNotUndefined(actual) &&
				context.sourceCode.getText(actual) === context.sourceCode.getText(expected) &&
				!Array.some(running(context, actual), part => WORK(part.type))
			)
		}
	}
])

function importedNames(node: ESTree.ImportDeclaration) {
	if (Array.isArrayEmpty(node.specifiers)) return ['']
	return Array.map(node.specifiers, specifier => {
		if (specifier.type === 'ImportSpecifier') return textOf(specifier.imported)
		return specifier.type === 'ImportNamespaceSpecifier' ? '*' : 'default'
	})
}

export const testBoundaries = rule([
	{
		files: TEST,
		message: OUTSIDE,
		selector: 'ImportDeclaration[importKind="value"]',
		when: node =>
			node.type === 'ImportDeclaration' &&
			Array.some(
				FORBIDDEN,
				pair => pair[0].test(node.source.value) && Array.some(importedNames(node), name => pair[1].test(name))
			)
	},
	{
		files: TEST,
		message: OUTSIDE,
		selector: ':matches(CallExpression, NewExpression)',
		when: node =>
			matches(
				node.type === 'NewExpression'
					? /^(?:globalThis\.)?(?:Response|WebSocket|XMLHttpRequest)$/u
					: /^(?:globalThis\.)?Response\.|\.(?:glob|readFile(?:String)?)$/u
			)(nameOf(node))
	},
	{files: TEST, message: OUTSIDE, selector: 'ImportExpression'},
	{
		files: NOT_TEST,
		message:
			'Keep test runners in test files. Test helpers export plain logic or Effect layers; tests import assert from @effect/vitest.',
		selector:
			':matches(ImportDeclaration, ImportExpression)[source.value=/^(?:@effect\\x2Fvitest|vitest|@vitest\\x2F[^\\x2F]+|vite-plus\\x2Ftest)(?:\\x2F|$)/]'
	}
])

export const testRegistration = rule([
	{
		message: 'Give the test at least one case: an empty table registers no tests.',
		selector: 'CallExpression[callee.property.name=/^(?:each|for)$/]',
		when: (node, context) => {
			if (!registers(context, node) || Predicate.isUndefined(node.arguments[0])) return false
			const cases = resolve(context, node.arguments[0])
			return cases.type === 'ArrayExpression' && Array.isArrayEmpty(cases.elements)
		}
	},
	{
		message: 'State the current rule in the present tense; delete scenarios about superseded code.',
		selector: 'CallExpression > .arguments:first-child',
		when: (node, context) =>
			Predicate.isNotNullish(node.parent) &&
			registers(context, node.parent) &&
			matches(
				/\b(?:regression|no longer|anymore|legacy|previous implementation)\b|(?:#|\b(?:issue|pr|pull request)\s*#?)\d+/iu
			)(textOf(resolve(context, node)))
	},
	{
		message: 'Register independent cases with it.effect.each(cases)(title, body), not a loop or collection callback.',
		selector:
			':matches(DoWhileStatement, ForInStatement, ForOfStatement, ForStatement, WhileStatement, CallExpression[callee.property.name=/^(?:flatMap|forEach|from|makeBy|map)$/] > :function) CallExpression[arguments.length>1]',
		when: (node, context) => registers(context, node) && Array.some(node.arguments, isFunction)
	},
	{
		message: UNFINISHED,
		selector: 'CallExpression > ObjectExpression.arguments:has(> Property[key.name=/^(?:fails|only|skip|todo)$/])',
		when: (node, context) => Predicate.isNotNullish(node.parent) && registers(context, node.parent)
	},
	{
		// The built-in rules read `it.only`, but no `it.effect.only`, no layer's `test.skip` and no condition.
		message: UNFINISHED,
		selector: 'MemberExpression > .property[name=/^(?:fails|only|runIf|skip|skipIf)$/]',
		when: (node, context) =>
			Predicate.isNotNullish(node.parent) && String.isNonEmpty(registration(context, node.parent))
	}
])

// A step that waits on a clock: a timer, or an Effect, Stream or Schedule that spaces its runs in time.
function isClockWait(context: Context, node: ESTree.Node) {
	return (
		(node.type === 'MemberExpression' &&
			matches(/^(?:Effect\.(?:delay|sleep)|Stream\.tick|Schedule\.(?:exponential|fibonacci|fixed|spaced|windowed))$/u)(
				nameOf(node)
			)) ||
		(node.type === 'CallExpression' && matches(/^set(?:Immediate|Interval|Timeout)$/u)(globalOf(context, node.callee)))
	)
}

// A clock wait, a yield to the scheduler, or an awaited tick such as `await Promise.resolve()`.
function isWait(context: Context, node: ESTree.Node) {
	return (
		isClockWait(context, node) ||
		nameOf(node) === 'Effect.yieldNow' ||
		(node.type === 'AwaitExpression' && called(node.argument) === 'Promise.resolve')
	)
}

type Loop = ESTree.DoWhileStatement | ESTree.ForStatement | ESTree.WhileStatement

// `i < 3` that the loop itself advances bounds it without asking the system under test anything.
function counts(context: Context, loop: Loop) {
	if (loop.test?.type !== 'BinaryExpression' || !matches(/^[<>]=?$/u)(loop.test.operator)) return false
	const counters = Array.filter([nameOf(loop.test.left), nameOf(loop.test.right)], String.isNonEmpty)
	return Array.some(running(context, loop), part => {
		if (part.type === 'UpdateExpression') return Array.contains(counters, nameOf(part.argument))
		return (
			part.type === 'AssignmentExpression' &&
			matches(/^[+-]=$/u)(part.operator) &&
			Array.contains(counters, nameOf(part.left))
		)
	})
}

// A loop polls when a condition about the outside world ends it: a conditional exit in its body, or a test other than `true` or a counter.
function polls(context: Context, loop: Loop) {
	const exits = Array.some(
		running(context, loop.body),
		part =>
			part.type === 'IfStatement' &&
			Array.some(running(context, part), inner => matches(/^(?:Break|Return|Throw)Statement$/u)(inner.type))
	)
	const asks = Predicate.isNotNullish(loop.test) && !(loop.test.type === 'Literal' && loop.test.value === true)
	return exits || (asks && !counts(context, loop))
}

// Everything one effect runs, for a call that is a step of its pipe.
function wholeOf(node: ESTree.Node) {
	return Predicate.isNotNullish(node.parent) && among(pipeline(node.parent), node) ? node.parent : node
}

function asserts(context: Context, node: ESTree.Node, seen: readonly ESTree.Node[] = []): boolean {
	return Array.some(within(context, node), part => {
		if (matches(/^assert\./u)(called(part))) return true
		const bound = resolve(context, part)
		return bound !== part && !among(seen, bound) && asserts(context, bound, [...seen, bound])
	})
}

// `{until}` or `{while}` without `times` repeats until the system under test changes, like a loop with no counter; repeating Queue.take waits for each element, which is a milestone.
function repeatsUnbounded(context: Context, node: ESTree.CallExpression) {
	return (
		Array.some(
			node.arguments,
			argument =>
				Predicate.isUndefined(optionOf(context, argument, 'times')) &&
				Predicate.isNotUndefined(optionOf(context, argument, 'until') ?? optionOf(context, argument, 'while'))
		) && !Array.some(within(context, wholeOf(node)), part => matches(/^Queue\.take(?:All|N)?$/u)(nameOf(part)))
	)
}

// Whether a registration gives its case a limit of its own: an option, or an argument after the body.
function setsLimit(context: Context, node: ESTree.CallExpression) {
	return (
		pipe(
			node.arguments,
			Array.dropWhile(
				argument =>
					!isFunction(resolve(context, argument)) &&
					(argument === node.arguments[0] || argument.type !== 'CallExpression')
			),
			Array.drop(1),
			Array.some(after => resolve(context, after).type !== 'ObjectExpression')
		) ||
		Array.some(node.arguments, argument =>
			Array.some(spelled(context, argument).properties, property =>
				matches(/^(?:repeats|retry|timeout)$/u)(propertyName(property))
			)
		)
	)
}

function isAdvance(node: ESTree.Node) {
	return matches(/^TestClock\.(?:adjust|setTime)$/u)(called(node))
}

// Whether the case or hook a node belongs to moves the TestClock; one that another case advances never moves this one's time.
function isDriven(context: Context, node: ESTree.Node) {
	const owner = Array.findFirst(ancestors(node), outer => registers(context, outer))
	return Array.some(
		within(
			context,
			Option.getOrElse(owner, () => context.sourceCode.ast)
		),
		isAdvance
	)
}

// The length a call spells out as its one literal, such as `'1 second'`, `500` milliseconds or `1n` nanosecond; a name or any other expression leaves it unknown.
function literalLength(node: ESTree.Node) {
	return pipe(
		node.type === 'CallExpression' ? node.arguments : [],
		Array.map(argument => (argument.type === 'Literal' ? argument.value : textOf(argument))),
		Array.map(value =>
			Schema.decodeUnknownOption(
				Schema.Union([Schema.DurationFromMillis, Schema.DurationFromNanos, Schema.DurationFromString])
			)(value)
		),
		Array.getSomes,
		Option.liftPredicate(lengths => lengths.length === 1),
		Option.flatMap(Array.head)
	)
}

// A wait of no length, such as `Effect.sleep(0)`, ends at once.
function takesTime(wait: ESTree.Node) {
	return !Option.exists(literalLength(wait.parent ?? wait), Duration.isZero)
}

function forks(context: Context, node: ESTree.Node) {
	return Array.some(running(context, node), part => matches(/^Effect\.fork/u)(nameOf(part)))
}

// Whether a `yield*` waits a node out in the fiber it stands in, rather than handing it to a fork or taking it as a value.
function isAwaited(context: Context, node: ESTree.Node): boolean {
	const next = consumer(node)
	if (next.type === 'YieldExpression') return true
	return (
		!(next === node.parent && next.type === 'CallExpression' && among(Array.drop(next.arguments, 1), node)) &&
		(next.type === 'CallExpression' || next.type === 'MemberExpression') &&
		!forks(context, next) &&
		isAwaited(context, next)
	)
}

// A sleep the test's own fiber waits out never ends when the clock moves only afterwards, or only by less in a fiber forked earlier.
function blocksItsClock(context: Context, wait: ESTree.Node) {
	const owner = Option.getOrUndefined(Array.findFirst(ancestors(wait), isFunction))
	if (Predicate.isNullish(owner?.body) || !isAwaited(context, wait) || !takesTime(wait)) return false
	const inPlace = running(context, owner.body)
	const advances = pipe(
		within(context, owner.body),
		Array.filter(isAdvance),
		Array.map(node => {
			const forked = pipe(
				[node, ...ancestors(node)],
				Array.takeWhile(outer => outer !== owner),
				Array.some(outer => outer.type === 'CallExpression' && forks(context, outer))
			)
			return {
				covers:
					called(node) === 'TestClock.setTime' ||
					!Option.exists(literalLength(node), length =>
						Option.exists(literalLength(wait.parent ?? wait), waited => Duration.isLessThan(length, waited))
					),
				earlier: forked && node.range[1] < wait.range[0],
				node,
				runs: forked || among(inPlace, node)
			}
		})
	)
	return (
		!Array.some(advances, advance => advance.earlier && advance.covers) &&
		Array.some(advances, advance => advance.earlier || (advance.runs && advance.node.range[0] > wait.range[1]))
	)
}

// How long a part of a clock's step is, as text or as a Duration constructor; days counted by a name from another file, such as a retention, are taken for many.
function isLongStep(context: Context, part: ESTree.Node) {
	const value = resolve(context, part)
	const unit = String.replace(called(value), 'Duration.', '')
	const count = value.type === 'CallExpression' ? value.arguments[0] : undefined
	const amount = Predicate.isUndefined(count) ? count : resolve(context, count)
	const retention =
		Predicate.isNotUndefined(count) &&
		Array.some(within(context, count), named => (importOf(context, named)?.source ?? 'effect') !== 'effect')
	if (matches(/^(?:days|weeks)$/u)(unit) && retention) return true
	const text = amount?.type === 'Literal' ? `${amount.value} ${unit}` : textOf(value)
	return Option.exists(Schema.decodeOption(Schema.DurationFromString)(text), Duration.isGreaterThan(Duration.days(2)))
}

export const testSynchronization = rule([
	{
		files: TEST,
		message:
			'Moving the clock this far runs every round it passes, hundreds of them: write the old records first with TestClock.setTime in the past, return to TestClock.setTime(0), and adjust by two days at most.',
		// A time after zero is as long a step from it; one before zero is negated.
		selector:
			'CallExpression[callee.object.name="TestClock"]:matches([callee.property.name="adjust"], [callee.property.name="setTime"][arguments.0.callee.property.name="toMillis"])',
		when: (node, context) =>
			node.type === 'CallExpression' &&
			Array.some(node.arguments, step =>
				Array.some(within(context, resolve(context, step)), part => isLongStep(context, part))
			)
	},
	{
		files: TEST,
		message: LIMIT,
		selector: 'CallExpression',
		when: (node, context) =>
			registers(context, node) &&
			(setsLimit(context, node) || matches(/\bflakyTest$/u)(registration(context, node.callee)))
	},
	{
		files: TEST,
		message: LIMIT,
		selector: 'MemberExpression[object.name="Effect"][property.name=/^timeout(?:Option|OrElse)?$/]',
		when: (node, context) => onRealClock(context, node) || !isDriven(context, node)
	},
	{
		files: TEST,
		message: POLLS,
		// The compiler reports the other timers.
		selector:
			'ImportDeclaration[source.value=/^(?:node:)?timers(?:\\x2Fpromises)?$/], CallExpression[callee.name="setImmediate"]'
	},
	{
		files: TEST,
		message:
			'Run each assertion once. Exercise retries in the service under test and assert its final answer after a milestone or TestClock adjustment.',
		selector:
			'CallExpression[callee.object.name="Effect"][callee.property.name=/^(?:re(?:peat|try)(?:OrElse)?|schedule)$/]',
		when: (node, context) => asserts(context, wholeOf(node))
	},
	{
		files: TEST,
		message: POLLS,
		selector:
			'CallExpression[callee.object.name="Effect"][callee.property.name=/^(?:eventually|re(?:peat|try)(?:OrElse)?)$/]',
		when: (node, context) =>
			node.type === 'CallExpression' &&
			(called(node) === 'Effect.eventually' ||
				Array.some(within(context, wholeOf(node)), part => isWait(context, part)) ||
				repeatsUnbounded(context, node))
	},
	{
		files: TEST,
		message: POLLS,
		selector: ':matches(DoWhileStatement, ForStatement, WhileStatement)',
		when: (node, context) =>
			(node.type === 'DoWhileStatement' || node.type === 'ForStatement' || node.type === 'WhileStatement') &&
			Array.some(running(context, node.body), part => isWait(context, part)) &&
			polls(context, node)
	},
	{
		files: TEST,
		message: 'Advance TestClock for time-dependent logic, or await its Deferred, Latch, Queue or Stream milestone.',
		selector: 'MemberExpression',
		when: (node, context) =>
			isClockWait(context, node) && (onRealClock(context, node) || (takesTime(node) && !isDriven(context, node)))
	},
	{
		files: TEST,
		message:
			'This wait blocks the fiber that advances TestClock, so the clock never moves: fork the waiting effect with Effect.forkChild before TestClock.adjust, then join it.',
		selector: 'MemberExpression[object.name="Effect"][property.name=/^(?:delay|sleep)$/]',
		when: (node, context) => blocksItsClock(context, node)
	}
])

export const noWallClock = rule([
	{
		files: TEST,
		message: REAL_TIME,
		// The Effect compiler's globalDate diagnostic owns Date.now() and new Date().
		selector: 'CallExpression',
		when: (node, context) =>
			node.type === 'CallExpression' &&
			matches(/^(?:Date|performance\.now|process\.hrtime(?:\.bigint)?)$/u)(globalOf(context, node.callee))
	},
	{
		files: TEST,
		message: REAL_TIME,
		selector: 'MemberExpression[object.name=/^(?:Clock|DateTime)$/]',
		when: (node, context) =>
			nameOf(node) === 'DateTime.nowUnsafe' ||
			(matches(/^(?:Clock\.|DateTime\.now)/u)(nameOf(node)) && onRealClock(context, node))
	},
	{
		files: NOT_TEST,
		message:
			'This wall-clock read bypasses the Effect Clock: use DateTime.now, with Stream.mapEffect for a stream callback.',
		selector: 'CallExpression[callee.object.name="DateTime"][callee.property.name="nowUnsafe"]',
		when: node => {
			// The nearest function decides: an event handler or a plain helper nested in a generator is not its execution body.
			const [, ...holders] = Array.dropWhile(ancestors(node), outer => !isFunction(outer))
			const [holder] = Array.dropWhile(holders, outer => matches(/^(?:ObjectExpression|Property)$/u)(outer.type))
			return matches(/^(?:Effect|Stream)\./u)(called(holder))
		}
	}
])
