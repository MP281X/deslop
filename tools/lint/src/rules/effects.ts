import {Array, Option, Predicate, String, Struct, pipe} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {dataFirst, isDual, isModule} from '#lib/modules.ts'
import {
	among,
	ancestors,
	called,
	consumer,
	consumers,
	insideGenerator,
	isFunction,
	lastOf,
	matches,
	nameOf,
	optionOf,
	pipeline,
	propertyName,
	readsOf,
	resolve,
	returned,
	returnedValues,
	steps,
	variableOf,
	within
} from '#lib/node.ts'
import type {FunctionNode, Slot} from '#lib/node.ts'
import {rule, visitRule} from '#lib/rule.ts'

const PER_ITEM =
	'CallExpression[callee.object.name="Effect"][callee.property.name=/^(?:forEach|partition)$/], CallExpression[callee.object.name="Stream"][callee.property.name="mapEffect"]'
const SOURCE = /(?<!\.test\.ts)$/u
const CAUSE = 'Keep the original failure as the new error’s cause: X.make({cause, message}).'
const OPTION_MATCH =
	'CallExpression[callee.object.name="Option"][callee.property.name="match"][arguments.length=2]:has(> ObjectExpression)'

// Whether an arrow's one parameter is read once, by this node.
function readOnlyBy(context: Context, arrow: ESTree.ArrowFunctionExpression, node: Slot) {
	const [parameter] = arrow.params
	return (
		arrow.params.length === 1 &&
		node?.type === 'Identifier' &&
		parameter?.type === 'Identifier' &&
		node.name === parameter.name &&
		variableOf(context, node)?.references.length === 1
	)
}

// `value => operation(value, …)`, an arrow that only passes its value on.
function forwards(context: Context, step: ESTree.Node) {
	return (
		step.type === 'ArrowFunctionExpression' &&
		step.body.type === 'CallExpression' &&
		matches(/^[\w.]+$/u)(context.sourceCode.getText(step.body.callee)) &&
		readOnlyBy(context, step, step.body.arguments[0])
	)
}

// A single step a plain call says as well; an arrow does real work, and an unknown curried call has no such form.
function plainStep(node: ESTree.Node, step: ESTree.Node) {
	const name = nameOf(step)
	return (
		(called(node) === 'pipe' || isModule(name)) &&
		(step.type === 'CallExpression'
			? isDual(name) || matches(/^Schema\.(?:annotate|check)$/u)(name)
			: step.type !== 'ArrowFunctionExpression')
	)
}

export const effectCallForm = rule([
	{
		message: 'Inline this expression or extract a const instead of an immediately invoked arrow `(() => …)()`.',
		selector: 'CallExpression[callee.type="ArrowFunctionExpression"]'
	},
	{
		message:
			'Call a function that takes its data first or last data-first (`Mod.fn(subject, arg)`), not curried then applied; refine a schema through its methods, and give it a decoding default as a pipeline step.',
		selector: 'CallExpression[arguments.length=1][callee.type="CallExpression"]',
		when: node =>
			node.type === 'CallExpression' &&
			node.callee.type === 'CallExpression' &&
			(isDual(nameOf(node.callee.callee)) ||
				matches(/^Schema\.(?:annotate|check|withDecodingDefault(?:Type)?Key)$/u)(nameOf(node.callee.callee)))
	},
	{
		message: 'One step is a plain call; reserve pipe for two or more steps.',
		selector: 'CallExpression',
		when: node => {
			const [, step, ...more] = pipeline(node)
			return Predicate.isNotUndefined(step) && Array.isArrayEmpty(more) && plainStep(node, step)
		}
	},
	{
		message: 'Use the operation itself as a pipeline step, not an arrow that forwards its value or pipes it onward.',
		selector: 'CallExpression',
		when: (node, context) =>
			pipe(
				pipeline(node),
				Array.drop(1),
				Array.some(
					step =>
						forwards(context, step) ||
						(step.type === 'ArrowFunctionExpression' && readOnlyBy(context, step, pipeline(step.body)[0]))
				)
			)
	},
	{
		message: 'Two or more steps on a subject are one pipeline.',
		selector: 'CallExpression',
		when: (node, context) =>
			dataFirst(context, node) &&
			dataFirst(context, node.arguments[0]) &&
			!(node.parent.type === 'CallExpression' && node.parent.arguments[0] === node && dataFirst(context, node.parent))
	},
	{
		message:
			'Pass the generator to Effect.fnUntraced(function* (input) { … }); use Effect.fn("Service.method") for a traced boundary.',
		selector:
			':matches(ArrowFunctionExpression, FunctionExpression[id=null])[async=false][generator=false][returnType=null]:not(VariableDeclarator > *, Property > *, PropertyDefinition > *)',
		when: (node, context) => {
			const generator = returned(node)
			return (
				isFunction(node) &&
				generator?.type === 'CallExpression' &&
				called(generator) === 'Effect.gen' &&
				generator.arguments.length === 1 &&
				Array.every(
					node.params,
					parameter => parameter.type === 'Identifier' && Predicate.isNotNullish(parameter.typeAnnotation)
				) &&
				!matches(/\b(?:arguments|this)\b/u)(context.sourceCode.getText(generator))
			)
		}
	}
])

const CAPTURED = matches(/^Effect\.(?:exit|option|result)$/u)
const HANDLED = matches(
	/^Effect\.(?:catch|catchCause|exit|ignore|ignoreCause|match|matchCause|option|orElseSucceed|result|succeed|sync|void)$/u
)

function callbackResult(node: FunctionNode) {
	const [last, ...before] = node.body?.type === 'BlockStatement' ? Array.reverse(node.body.body) : []
	if (Array.some(before, statement => statement.type !== 'VariableDeclaration')) return undefined
	return last?.type === 'ReturnStatement' ? last.argument : returned(node)
}

// The last operation an item's callback runs, a map over its outcome left out.
function outcome(context: Context, value: Slot): string {
	const node = Predicate.isNullish(value) ? value : resolve(context, value)
	if (Predicate.isNullish(node)) return ''
	if (isFunction(node)) return outcome(context, callbackResult(node))
	if (called(node) === 'Effect.fnUntraced' && node.type === 'CallExpression') return nameOf(lastOf(node.arguments))
	return pipe(
		steps(node),
		Array.findLast(step => step.name !== 'Effect.map'),
		Option.match({onNone: () => nameOf(node), onSome: Struct.get('name')})
	)
}

function batchUsage(context: Context, node: ESTree.CallExpression) {
	const next = consumer(node)
	const reader = nameOf(next)
	const replacement = next.type === 'CallExpression' && reader === 'Effect.andThen' ? lastOf(next.arguments) : undefined
	return {
		discarded:
			matches(/^(?:Effect\.(?:as|asVoid|ignore|ignoreCause)|Stream\.runDrain)$/u)(reader) ||
			// andThen takes a callback that reads the results, or an effect that replaces them.
			matches(/^Effect\.(?:(?:fail|gen|log|logInfo|sleep|succeed|sync)\(|void$)/u)(
				context.sourceCode.getText(Predicate.isUndefined(replacement) ? node : resolve(context, replacement))
			) ||
			(next.type === 'YieldExpression' && next.parent.type === 'ExpressionStatement'),
		ignored: matches(/^Effect\.(?:ignore|ignoreCause|option)$/u)(reader),
		// `const [, saved] = yield* …` reads only the successes.
		onlySuccesses:
			next.type === 'YieldExpression' &&
			next.parent.type === 'VariableDeclarator' &&
			next.parent.id.type === 'ArrayPattern' &&
			Predicate.isNullish(next.parent.id.elements[1])
	}
}

// What becomes of the results of a call over many items: its own options, then what reads it.
function batch(context: Context, node: ESTree.CallExpression) {
	const options = lastOf(node.arguments)
	const configured = Predicate.isNotUndefined(options) && resolve(context, options).type === 'ObjectExpression'
	const usage = batchUsage(context, node)
	return {
		...usage,
		concurrent: matches(/^(?:'unbounded'|[1-9]\d+|[2-9])$/u)(
			context.sourceCode.getText(optionOf(context, options, 'concurrency') ?? node)
		),
		discarded: context.sourceCode.getText(optionOf(context, options, 'discard') ?? node) === 'true' || usage.discarded,
		outcome: outcome(context, lastOf(configured ? Array.dropRight(node.arguments, 1) : node.arguments))
	}
}

export const isolateItemFailure = rule([
	{
		files: SOURCE,
		message: 'Use the captured failures or log each failed item before discarding the batch results.',
		selector: PER_ITEM,
		when: (node, context) => {
			if (node.type !== 'CallExpression') return false
			const items = batch(context, node)
			const partition = called(node) === 'Effect.partition'
			return (partition || CAPTURED(items.outcome)) && (items.discarded || (partition && items.onlySuccesses))
		}
	},
	{
		files: SOURCE,
		message:
			'Handle failure per item so its siblings run. Keep both outputs of Effect.partition or log each failure inside the callback.',
		selector: PER_ITEM,
		when: (node, context) => {
			if (node.type !== 'CallExpression' || called(node) === 'Effect.partition') return false
			const items = batch(context, node)
			// A serial operation may need to fail as a unit. Ignoring the whole batch still skips later items.
			return (items.concurrent || items.ignored) && !HANDLED(items.outcome)
		}
	}
])

// The fields a failure is made with: `X.make({…})` or `new X({…})`.
function madeWith(node: Slot) {
	const fields =
		node?.type === 'NewExpression' || (node?.type === 'CallExpression' && matches(/\.make$/u)(called(node)))
			? node.arguments[0]
			: undefined
	return fields?.type === 'ObjectExpression' ? fields : undefined
}

// Whether a failure's `cause`, or that of a failure nested in it, still holds the original; its message alone does not.
function keepsCause(context: Context, fields: ESTree.ObjectExpression, original: readonly ESTree.Node[]): boolean {
	return Array.some(fields.properties, property => {
		if (property.type !== 'Property') return false
		const nested = madeWith(property.value)
		return (
			(Predicate.isNotUndefined(nested) && keepsCause(context, nested, original)) ||
			(propertyName(property) === 'cause' &&
				Array.some(
					within(context, property.value),
					part =>
						part.type === 'Identifier' &&
						among(original, part) &&
						!(part.parent.type === 'MemberExpression' && propertyName(part.parent) === 'message') &&
						!(part.parent.type === 'UnaryExpression' && part.parent.operator === 'void')
				))
		)
	})
}

// Whether a callback makes a new failure without the one it is given. One without a parameter drops it as surely, unless the failure only says a value is absent.
function dropsCause(context: Context, callback: Slot, options: {readonly detailed: boolean}) {
	const node = Predicate.isNullish(callback) ? callback : resolve(context, callback)
	const fields = madeWith(returned(node))
	if (Predicate.isNullish(node) || !isFunction(node) || Predicate.isUndefined(fields)) return false
	const [parameter] = node.params
	return Predicate.isUndefined(parameter)
		? options.detailed
		: parameter.type === 'Identifier' &&
				!keepsCause(context, fields, readsOf(variableOf(context, returned(node) ?? node, parameter.name)))
}

// A value and the steps after it, in a pipe or in the arguments of Effect.fn, whose first is the function the others follow.
function flow(node: Slot) {
	return node?.type === 'CallExpression' && matches(/^Effect\.fn(?:Untraced)?$/u)(called(node))
		? node.arguments
		: pipeline(node)
}

// Whether the Effect a step maps shows in the code and fails with more than an absent value.
function detailed(context: Context, node: ESTree.CallExpression) {
	const source =
		node.arguments.length > 1 ? node.arguments[0] : lastOf(Array.takeWhile(flow(node.parent), step => step !== node))
	return (
		Predicate.isNotUndefined(source) &&
		!Array.some(within(context, source), part => matches(/^Effect\.from(?:NullishOr|Option)$/u)(nameOf(part)))
	)
}

function logs(context: Context, node: ESTree.Node) {
	return Array.some(within(context, node), part =>
		matches(/^Effect\.log(?:Debug|Error|Fatal|Info|Trace|Warning)$/u)(called(part))
	)
}

export const recoverNamedFailures = rule([
	{
		message:
			'Recover with Effect.catchTag for a named failure, use Effect.option for absence, or log the failure before recovering; do not turn every failure into an ordinary result.',
		selector:
			'CallExpression[callee.object.name="Effect"][callee.property.name=/^(?:catch|catchCause|orElseSucceed)$/]',
		when: (node, context) =>
			!logs(context, node) &&
			!Array.some(
				flow(node.parent),
				step => matches(/^Effect\.tap(?:Cause|Error)$/u)(called(step)) && logs(context, step)
			)
	},
	{
		message: 'Choose recovery or retry by a typed reason or tag, not message wording.',
		selector:
			'CallExpression[callee.object.name="Effect"][callee.property.name=/^(?:catchIf|retry)$/]:has(BinaryExpression[operator=/^[!=]==?$/] > MemberExpression[property.name="message"])'
	},
	{
		message: CAUSE,
		selector: 'CallExpression[callee.object.name="Effect"][callee.property.name="mapError"]',
		when: (node, context) =>
			node.type === 'CallExpression' && dropsCause(context, lastOf(node.arguments), {detailed: detailed(context, node)})
	},
	{
		message: CAUSE,
		selector: 'CallExpression[callee.object.name="Effect"][callee.property.name="mapBoth"]',
		when: (node, context) =>
			node.type === 'CallExpression' &&
			dropsCause(context, optionOf(context, lastOf(node.arguments), 'onFailure'), {detailed: detailed(context, node)})
	},
	{
		message: CAUSE,
		selector: 'CallExpression[callee.object.name="Effect"][callee.property.name=/^try(?:Promise)?$/]',
		when: (node, context) =>
			node.type === 'CallExpression' &&
			dropsCause(context, optionOf(context, node.arguments[0], 'catch'), {detailed: true})
	},
	{
		message:
			'Keep the typed failure with its cause, or log best-effort work with Effect.ignore({log: "Warn", message}); do not drop it or turn it into a defect.',
		selector: 'MemberExpression[object.name="Effect"][property.name=/^(?:ignore|ignoreCause|orDie)$/]',
		when: (node, context) =>
			!(
				node.parent?.type === 'CallExpression' &&
				matches(/^(?:true$|['"])/u)(
					context.sourceCode.getText(optionOf(context, lastOf(node.parent.arguments), 'log') ?? node)
				)
			)
	}
])

// Whether an options object gives a key a value other than undefined.
function gives(context: Context, options: ESTree.Node, name: string) {
	const option = optionOf(context, options, name)
	return Predicate.isNotUndefined(option) && nameOf(option) !== 'undefined'
}

type RetryPolicy = {readonly bound: boolean; readonly named: boolean}

function anyOf(policies: readonly RetryPolicy[]) {
	return {bound: Array.some(policies, Struct.get('bound')), named: Array.some(policies, Struct.get('named'))}
}

// Schedules that continue while any of them continues end only when every one does.
function allOf(policies: readonly RetryPolicy[]) {
	return {
		...anyOf(policies),
		bound: Array.isReadonlyArrayNonEmpty(policies) && Array.every(policies, Struct.get('bound'))
	}
}

function hasLimit(context: Context, limit: Slot) {
	return limit?.type !== 'ObjectExpression' || Array.some(['duration', 'times'], key => gives(context, limit, key))
}

// What a schedule builder or one of Schedule's own operations adds to the policies it is given.
function schedulePolicy(context: Context, node: ESTree.CallExpression, parts: readonly RetryPolicy[]) {
	if (node.callee.type === 'Identifier') {
		// A builder's own parameter, as `$` in `Stream.retry(stream, $ => …)`, only types the schedule it receives.
		return variableOf(context, node.callee)?.defs[0]?.type === 'Parameter' ? anyOf(parts) : anyOf([])
	}
	const name = nameOf(node.callee)
	if (matches(/^Schedule\.(?:concat|min)$/u)(name)) return allOf(parts)
	return anyOf([
		...(String.startsWith(name, 'Schedule.') ? parts : []),
		{
			bound:
				matches(/^Schedule\.(?:during|recurs)$/u)(name) ||
				(name === 'Schedule.upTo' && hasLimit(context, lastOf(node.arguments))),
			named: name === 'Schedule.while'
		}
	])
}

function retryOptions(context: Context, node: ESTree.ObjectExpression, read: (child: ESTree.Node) => RetryPolicy) {
	const schedule = optionOf(context, node, 'schedule')
	const own = {
		bound: gives(context, node, 'times'),
		named: gives(context, node, 'while') || gives(context, node, 'until')
	}
	return anyOf(Predicate.isUndefined(schedule) ? [own] : [own, read(schedule)])
}

// What ends a retry (a count, a duration, a time budget; a cadence such as Schedule.spaced never does) and what names the failures it retries, through named policies, builders and pipes. A call this cannot see into ends nothing.
function policyOf(context: Context, value: ESTree.Node, seen: readonly ESTree.Node[] = []): RetryPolicy {
	const node = resolve(context, value)
	if (among(seen, node)) return anyOf([])
	function read(child: ESTree.Node) {
		return policyOf(context, child, [...seen, node])
	}
	if (isFunction(node)) return allOf(Array.map(returnedValues(context, node), read))
	if (node.type === 'ObjectExpression') return retryOptions(context, node, read)
	if (node.type !== 'CallExpression') return {bound: nameOf(node) === 'Schedule.once', named: false}
	const piped = pipeline(node)
	if (Array.isArrayNonEmpty(piped)) return anyOf(Array.map(piped, read))
	if (node.callee.type === 'Identifier') {
		const callee = resolve(context, node.callee)
		if (callee !== node.callee) return read(callee)
	}
	return schedulePolicy(
		context,
		node,
		pipe(
			node.arguments,
			Array.flatMap(argument =>
				argument.type === 'ArrayExpression' ? Array.filter(argument.elements, Predicate.isNotNull) : [argument]
			),
			Array.map(read)
		)
	)
}

// Whether a retry runs under a timeout, or every read of the const it is bound to does.
function budgeted(context: Context, node: ESTree.Node): boolean {
	if (Array.some(consumers(node), step => called(step) === 'Effect.timeout')) return true
	const declared = consumer(node)
	const reads = declared.type === 'VariableDeclarator' ? readsOf(variableOf(context, declared.id)) : []
	return Array.isArrayNonEmpty(reads) && Array.every(reads, read => budgeted(context, read))
}

export const retryPolicy = rule([
	{
		message:
			'Name retryable failures with while/until and end the retry with times, Schedule.recurs, Schedule.upTo with a duration or times, Schedule.during or a timeout around it; a cadence such as Schedule.spaced alone retries forever, and a times set to undefined or an empty Schedule.upTo limit ends nothing. Use HttpClient.retryTransient for HTTP.',
		selector:
			'CallExpression:matches([callee.object.name=/^(?:Effect|Stream)$/][callee.property.name="retry"], [callee.object.name="HttpClient"][callee.property.name="retryTransient"])',
		when: (node, context) => {
			const value = node.type === 'CallExpression' ? lastOf(node.arguments) : undefined
			const policy = Predicate.isUndefined(value) ? anyOf([]) : policyOf(context, value)
			return !(
				(policy.bound || budgeted(context, node)) &&
				(policy.named || called(node) === 'HttpClient.retryTransient')
			)
		}
	}
])

// An operation of Effect that yields an Effect, a span's own boundary left out.
const EFFECT = matches(/^Effect\.(?!withSpan$|(?:is|run)(?:[A-Z]|$))/u)
const CONSTRUCTOR = matches(
	/^Effect\.(?:all|callback|die|dieSync|fail|failSync|fromResult|gen|promise|scoped|sleep|succeed|suspend|sync|try|tryPromise)$/u
)

// An Effect by its syntax alone: a constructor, a constant, or one of them piped through Effect steps.
function makesEffect(node: ESTree.Node): boolean {
	const [subject, ...applied] = pipeline(node)
	if (Predicate.isNotUndefined(subject)) {
		return makesEffect(subject) && Array.every(applied, step => EFFECT(nameOf(step)))
	}
	return node.type === 'CallExpression'
		? CONSTRUCTOR(called(node))
		: matches(/^Effect\.(?:never|undefined|void)$/u)(nameOf(node))
}

function isGenerator(node: Slot) {
	return node?.type === 'FunctionExpression' && node.generator
}

// `Effect.fnUntraced(…)`, or an `Effect.fn` given its function without a name.
function untraced(node: Slot) {
	return (
		node?.type === 'CallExpression' &&
		node.callee.type === 'MemberExpression' &&
		(called(node) === 'Effect.fnUntraced' ||
			(called(node) === 'Effect.fn' && Predicate.isNotUndefined(node.arguments[0]) && isFunction(node.arguments[0])))
	)
}

function returnedByMake(around: readonly ESTree.Node[]) {
	const [factory, ...outside] = Array.dropWhile(around, outer => !isFunction(outer))
	const made = Array.findFirst(outside, outer => outer.type !== 'CallExpression' && outer.type !== 'MemberExpression')
	return (
		around[1]?.type === 'ReturnStatement' &&
		isGenerator(factory) &&
		called(outside[0]) === 'Effect.gen' &&
		Option.exists(made, property => propertyName(property) === 'make')
	)
}

// The name `Service.method` of a property that is a public method: one of the object a service's `make` returns, or of `Service.of({…})`.
function serviceMethod(node: ESTree.Node) {
	const around = ancestors(node)
	const [object, holder] = around
	const service = Option.getOrUndefined(
		Array.findFirst(
			around,
			outer => outer.type === 'ClassDeclaration' && nameOf(outer.superClass) === 'Context.Service'
		)
	)
	if (node.type !== 'Property' || object?.type !== 'ObjectExpression' || service?.type !== 'ClassDeclaration') return ''
	const name = nameOf(service.id)
	return returnedByMake(around) || called(holder) === '.of' || called(holder) === `${name}.of`
		? `${name}.${propertyName(node)}`
		: ''
}

// Every span name a method's value gives itself.
function spanNames(context: Context, value: ESTree.Node): readonly ESTree.Node[] {
	const node = resolve(context, value)
	if (node.type === 'ArrowFunctionExpression') {
		return Array.flatMap(returnedValues(context, node), found => spanNames(context, found))
	}
	const last = lastOf(steps(node))
	if (last?.name === 'Effect.withSpan') return Array.take(last.args, 1)
	const traced = node.type === 'CallExpression' && node.callee.type === 'CallExpression' ? node.callee : node
	return called(traced) === 'Effect.fn' && traced.type === 'CallExpression' ? Array.take(traced.arguments, 1) : []
}

function mentions(context: Context, node: ESTree.Node, name: RegExp) {
	return Array.some(within(context, node), part => part.type === 'MemberExpression' && name.test(nameOf(part)))
}

// Whether an exported generator only prepares: it returns functions, Effects or routes for later, or nothing after it started work that goes on. One that does some of it may be either.
function setup(context: Context, node: Slot) {
	if (node?.type !== 'FunctionExpression') return {only: false, some: false}
	const parts = Array.flatMap(returnedValues(context, node), found => {
		const value = resolve(context, found)
		if (value.type === 'ArrayExpression') return Array.filter(value.elements, Predicate.isNotNull)
		if (value.type !== 'ObjectExpression') return [value]
		return Array.map(value.properties, part => (part.type === 'Property' ? resolve(context, part.value) : part))
	})
	const later = Array.filter(
		parts,
		part =>
			isFunction(part) ||
			(part.type === 'CallExpression' &&
				Array.some([part, part.callee], call => matches(/^(?:Effect|SqlSchema|route)\./u)(called(call))))
	)
	const some =
		Array.isArrayNonEmpty(later) ||
		Array.some(within(context, node), part => matches(/^(?:Effect\.fork(?:In|Scoped)|everySoOften)$/u)(nameOf(part)))
	return {only: some && parts.length === later.length, some}
}

// What an app exports carries a span, save what it does once, as it starts.
function exportedSpan(context: Context, made: ESTree.CallExpression, id: ESTree.BindingIdentifier) {
	const prepares = setup(context, made.arguments[0])
	if (called(made.callee) === 'Effect.fn' && prepares.only) {
		context.report({
			message:
				'Write what an app does once, as it starts, with Effect.fnUntraced: its span waits for nothing, and what it starts would log under it for good.',
			node: id
		})
	}
	if (untraced(made) && !prepares.some) {
		context.report({
			message: `Trace this exported function with Effect.fn('<Module>.${id.name}'), the module named for its file or its folder.`,
			node: id
		})
	}
}

function localSpan(context: Context, made: ESTree.CallExpression, id: ESTree.BindingIdentifier) {
	if (untraced(made) || made.callee.type === 'CallExpression') {
		context.report({
			message: isGenerator(made.arguments[0])
				? 'Write this local helper with Effect.fnUntraced; only exported functions and service methods carry spans.'
				: 'Write this local helper as a plain function returning its Effect; only exported functions and service methods carry spans.',
			node: id
		})
	}
}

export const serviceMethodSpan = visitRule(context => ({
	'ClassDeclaration Property': (node: ESTree.Node) => {
		const name = serviceMethod(node)
		if (String.isEmpty(name) || node.type !== 'Property') return
		const value = resolve(context, node.value)
		// The compiler asks for the span of an arrow written in place. It cannot see through a name.
		const named =
			node.value.type === 'Identifier' &&
			value.type === 'ArrowFunctionExpression' &&
			Array.some(returnedValues(context, value), found => {
				const made = resolve(context, found)
				return EFFECT(lastOf(steps(made))?.name ?? nameOf(made))
			})
		if (untraced(value) || named) {
			context.report({message: `Trace this public service method with Effect.fn('${name}').`, node: node.key})
		}
		for (const span of spanNames(context, node.value)) {
			if (span.type === 'Literal' && span.value !== name) {
				context.report({message: `Name this public service method's span '${name}'.`, node: span})
			}
		}
	},
	'ExportNamedDeclaration > FunctionDeclaration[async=false][generator=false]': (node: ESTree.Node) => {
		if (node.type !== 'FunctionDeclaration' || Predicate.isNull(node.id)) return
		const values = returnedValues(context, node)
		// The compiler converts a direct generator.
		const direct = returned(node)
		if (called(direct) === 'Effect.gen' && direct?.type === 'CallExpression' && isGenerator(direct.arguments[0])) return
		if (Array.isArrayNonEmpty(values) && Array.every(values, makesEffect)) {
			context.report({
				message: `Trace this exported function with Effect.fn('<Module>.${node.id.name}'), the module named for its file or its folder.`,
				node: node.id
			})
		}
	},
	'VariableDeclarator[id.type="Identifier"][init.type="CallExpression"]': (
		node: ESTree.VariableDeclarator & {readonly id: ESTree.BindingIdentifier; readonly init: ESTree.CallExpression}
	) => {
		const reads = Array.map(variableOf(context, node.id)?.references ?? [], reference => reference.identifier.parent)
		if (
			node.parent.parent?.type === 'ExportNamedDeclaration' ||
			Array.some(reads, read => matches(/^Export(?:Specifier|DefaultDeclaration)$/u)(read.type))
		) {
			exportedSpan(context, node.init, node.id)
			return
		}
		// A binding a public service property reads is that method.
		if (called(node.init) !== 'Effect.fn' || Array.some(reads, read => String.isNonEmpty(serviceMethod(read)))) return
		localSpan(context, node.init, node.id)
	}
}))

export const optionEarlyReturn = rule([
	{
		message: 'In a generator, return early with `if (Option.isNone(x)) return …`, then read `x.value`.',
		selector: `:matches(ReturnStatement, ReturnStatement > YieldExpression[delegate=true]) > ${OPTION_MATCH}`,
		when: insideGenerator
	},
	{
		message: 'In a generator, run the Some case under `if (Option.isSome(x))` and read `x.value`.',
		selector: `ExpressionStatement > YieldExpression[delegate=true] > ${OPTION_MATCH}`,
		when: (node, context) =>
			insideGenerator(node) &&
			node.type === 'CallExpression' &&
			nameOf(returned(optionOf(context, node.arguments[1], 'onNone'))) === 'Effect.void'
	}
])

// Whether a call repeats for good: a bare schedule does, and one in options stops at its `while`, `until` or `times`.
function repeats(context: Context, node: ESTree.Node) {
	const schedule = node.type === 'CallExpression' ? lastOf(node.arguments) : undefined
	return (
		matches(/^Effect\.(?:repeat|schedule)$/u)(called(node)) &&
		Predicate.isNotUndefined(schedule) &&
		Array.every(['times', 'until', 'while'], key => Predicate.isUndefined(optionOf(context, schedule, key))) &&
		mentions(context, schedule, /^Schedule\.(?:cron|fixed|spaced|windowed)$/u)
	)
}

function forkTarget(node: ESTree.MemberExpression) {
	// The step is the fork itself, or a call of it with its scope or options.
	const step = node.parent.type === 'CallExpression' && node.parent.callee === node ? node.parent : node
	// A fork passed on by name, as in `Effect.forEach(checks, Effect.forkScoped)`, runs what the call around it holds.
	return among(flow(step.parent), step) || (step === node && node.parent.type === 'CallExpression') ? step.parent : step
}

// Only a server forks work for its whole life, so a timer in a page or a phone's screen is none of these.
export const everySoOften = visitRule(context => ({
	'MemberExpression[object.name="Effect"][property.name=/^(?:forkDetach|forkIn|forkScoped)$/]': (
		node: ESTree.MemberExpression
	) => {
		const forked = forkTarget(node)
		if (
			!matches(/\.test\.ts$/u)(context.filename) &&
			(mentions(context, forked, /^Stream\.tick$/u) ||
				Array.some(within(context, forked), part => repeats(context, part)) ||
				(mentions(context, forked, /^Effect\.forever$/u) &&
					mentions(context, forked, /^Effect\.(?:delay|sleep|timeoutOption|timeoutOrElse)$/u)))
		) {
			context.report({
				message:
					'Run it through everySoOften of @deslop/runtime/server/rounds, which records a round only when it changed something, failed or was slow.',
				node: forked
			})
		}
	}
}))

// Whether a type is an object's shape written out, there or under a name of the same file.
function writesShape(context: Context, type: Slot) {
	if (type?.type !== 'TSTypeReference') return type?.type === 'TSTypeLiteral'
	const named = variableOf(context, type, nameOf(type.typeName))?.defs[0]?.node
	return named?.type === 'TSTypeAliasDeclaration' && named.typeAnnotation.type === 'TSTypeLiteral'
}

function serviceShape(context: Context, base: Slot) {
	return (
		nameOf(base) === 'Context.Service' &&
		base?.type === 'CallExpression' &&
		base.callee.type === 'CallExpression' &&
		writesShape(context, base.callee.typeArguments?.params[1])
	)
}

// A service's shape is what its `make` returns: written by hand, every method stands twice.
export const inferredService = rule([
	{
		message:
			'Give Context.Service<Self>()(id, {make}) and let `make` supply the shape, with its comments and parameter types beside each method.',
		selector:
			'ClassDeclaration > ClassBody > [static=true] CallExpression[callee.object.name="Layer"][callee.property.name="effect"]',
		when: (node, context) => {
			const service = Option.getOrUndefined(
				Array.findFirst(ancestors(node), outer => outer.type === 'ClassDeclaration')
			)
			if (node.type !== 'CallExpression' || service?.type !== 'ClassDeclaration') return false
			const [supplied] = node.arguments
			return (
				(supplied?.type === 'ThisExpression' || nameOf(supplied) === service.id?.name) &&
				serviceShape(context, service.superClass)
			)
		}
	}
])
