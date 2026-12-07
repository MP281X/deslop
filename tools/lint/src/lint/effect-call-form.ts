import {
	Array,
	Boolean,
	Cache,
	Cause,
	Chunk,
	Config,
	Context,
	DateTime,
	Duration,
	Effect,
	Equal,
	Exit,
	Fiber,
	Function,
	HashMap,
	HashSet,
	Layer,
	Match,
	MutableHashMap,
	MutableList,
	MutableRef,
	Number,
	Option,
	Order,
	Predicate,
	Queue,
	Record,
	Result,
	Ref,
	Schedule,
	Schema,
	Semaphore,
	Stream,
	String,
	Struct,
	SubscriptionRef,
	SynchronizedRef,
	pipe
} from 'effect'

import {Command} from 'effect/cli'
import {Headers, HttpClient, HttpClientRequest, HttpClientResponse, HttpRouter, HttpServerResponse} from 'effect/http'
import {Atom, AtomRegistry, AsyncResult, Reactivity} from 'effect/reactivity'
import {defineRule} from 'vite-plus/lint/plugins'
import type {Context as LintContext, ESTree, Fixer} from 'vite-plus/lint/plugins'

import {
	effectImport,
	enclosingPipeline,
	importedMember,
	isImportBinding,
	matches,
	memberName,
	pipeline,
	pipelineOf,
	removeSpecifier,
	returnedExpression,
	variableFromScope
} from '#lib/ast.ts'
import type {Pipeline} from '#lib/ast.ts'
import {effectModuleStep, pipeableSubject, receiverText} from '#lint/pipe-form.ts'

// Unlike Function.dual, these overloads dispatch on which argument is a string.
const STRING_SUBJECT = ['padEnd', 'padStart', 'slice', 'substring']
const STRING_SEARCH = ['endsWith', 'includes', 'indexOf', 'lastIndexOf', 'localeCompare', 'startsWith']

const MODULES: Record.ReadonlyRecord<string, Record.ReadonlyRecord<string, unknown>> = {
	Array,
	AsyncResult,
	Atom,
	AtomRegistry,
	Boolean,
	Cache,
	Cause,
	Chunk,
	Command,
	Config,
	Context,
	DateTime,
	Duration,
	Effect,
	Equal,
	Exit,
	Fiber,
	Function,
	HashMap,
	HashSet,
	Headers,
	HttpClient,
	HttpClientRequest,
	HttpClientResponse,
	HttpRouter,
	HttpServerResponse,
	Layer,
	Match,
	MutableHashMap,
	MutableList,
	MutableRef,
	Number,
	Option,
	Order,
	Predicate,
	Queue,
	Reactivity,
	Record,
	Ref,
	Result,
	Schedule,
	Schema,
	Semaphore,
	Stream,
	String,
	Struct,
	SubscriptionRef,
	SynchronizedRef
}

function stringArgument(node: ESTree.Node) {
	if (node.type !== 'MemberExpression' || node.object.type !== 'Identifier' || node.object.name !== 'String') {
		return undefined
	}
	const method = Option.getOrUndefined(memberName(node))
	if (method === undefined) return undefined
	if (Array.contains(STRING_SUBJECT, method)) return 0
	if (Array.contains(STRING_SEARCH, method)) return 1
	return undefined
}

function moduleSource(name: string) {
	if (name === 'Command') return 'effect/cli'
	if (Array.contains(['Atom', 'AtomRegistry', 'AsyncResult', 'Reactivity'], name)) return 'effect/reactivity'
	if (
		Array.contains(
			['Headers', 'HttpClient', 'HttpClientRequest', 'HttpClientResponse', 'HttpRouter', 'HttpServerResponse'],
			name
		)
	) {
		return 'effect/http'
	}
	return 'effect'
}

// Function.dual's installed implementation dispatches on arguments; curried-only functions do not.
const DUALS = new WeakMap<object, boolean>()

// Layer constructors curry the service tag, not the data; their direct overload keeps that tag first.
function tagFirst(node: ESTree.Node) {
	if (node.type !== 'MemberExpression' || node.object.type !== 'Identifier') return false
	if (node.object.name === 'Layer') {
		return Option.exists(memberName(node), name => Array.contains(['effect', 'succeed', 'sync'], name))
	}
	return (
		node.object.name === 'Semaphore' &&
		Option.exists(memberName(node), name =>
			Array.contains(['withPermit', 'withPermits', 'withPermitsIfAvailable'], name)
		)
	)
}

// SqlClient installs this readonly function without a receiver; arbitrary object methods keep theirs.
function transaction(context: LintContext, node: ESTree.Node) {
	if (
		node.type !== 'MemberExpression' ||
		node.object.type !== 'Identifier' ||
		!Option.contains(memberName(node), 'withTransaction')
	) {
		return false
	}
	return Option.exists(
		variableFromScope({name: node.object.name, scope: context.sourceCode.getScope(node)}),
		variable =>
			Array.some(variable.defs, definition => {
				if (definition.node.type !== 'VariableDeclarator' || definition.node.init?.type !== 'YieldExpression') {
					return false
				}

				return (
					definition.node.init.argument?.type === 'MemberExpression' &&
					definition.node.init.argument.object.type === 'Identifier' &&
					Option.contains(memberName(definition.node.init.argument), 'SqlClient') &&
					isImportBinding({
						context,
						importedName: 'SqlClient',
						node: definition.node.init.argument.object,
						source: 'effect/sql'
					})
				)
			})
	)
}

function dual(context: LintContext, node: ESTree.Node) {
	if (node.type !== 'MemberExpression' || node.computed || node.object.type !== 'Identifier') return Option.none()
	const module = node.object.name
	if (!isImportBinding({context, importedName: module, node: node.object, source: moduleSource(module)})) {
		return Option.none()
	}
	return pipe(
		memberName(node),
		Option.flatMap(name => Option.fromNullishOr(MODULES[module]?.[name])),
		Option.filter(Predicate.isFunction),
		Option.filter(fn => {
			const cached = DUALS.get(fn)
			if (cached !== undefined) return cached
			const result =
				fn === Effect.provideService ||
				fn === Effect.withSpan ||
				fn === Effect.withParentSpan ||
				fn === Effect.withSpanScoped ||
				fn === Stream.withSpan ||
				fn === Layer.withSpan ||
				fn === Equal.equals ||
				tagFirst(node) ||
				stringArgument(node) !== undefined ||
				matches(/return function \(self\)|return self => body\(self, \.\.\.args\)/u)(fn.toString())
			DUALS.set(fn, result)
			return result
		})
	)
}

// Only immutable reads and constructors of Effects or values that run nothing when built may move across a step; other arguments keep their evaluation order.
function stableConstructor(context: LintContext, node: ESTree.CallExpression) {
	return (
		node.callee.type === 'MemberExpression' &&
		node.callee.object.type === 'Identifier' &&
		Array.contains(
			[
				'Array.empty',
				'Function.constant',
				'Effect.succeed',
				'Effect.sync',
				'Effect.sleep',
				'Effect.promise',
				'Effect.tryPromise',
				'Effect.suspend',
				'Effect.fail',
				'Effect.failCause',
				'Effect.die',
				// This installed API constructs an Effect; unlike annotateLogs, it has no subject overload.
				'Effect.annotateLogsScoped',
				'Ref.update',
				'Queue.offer',
				'Effect.gen',
				'Effect.fn',
				'Effect.fnUntraced',
				'Effect.andThen',
				'Effect.forEach',
				'Effect.ignore',
				'Order.mapInput',
				'Order.flip',
				'Order.combine',
				'Schema.is',
				'Command.make',
				'Command.withSubcommands',
				'Command.withSharedFlags',
				'Schema.withDecodingDefaultTypeKey',
				'Schema.withDecodingDefaultKey'
			],
			`${node.callee.object.name}.${Option.getOrElse(memberName(node.callee), Function.constant(''))}`
		) &&
		isImportBinding({
			context,
			importedName: node.callee.object.name,
			node: node.callee.object,
			source: moduleSource(node.callee.object.name)
		})
	)
}

function argumentKind(context: LintContext, node: ESTree.Node): string {
	if (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression') return 'function'
	if (node.type === 'Literal' && Predicate.isString(node.value)) return 'string'
	if (node.type === 'TemplateLiteral') return 'string'
	if (node.type === 'ArrayExpression') return 'array'
	if (node.type === 'ObjectExpression') return 'object'
	if (node.type !== 'Identifier') return 'unknown'
	return pipe(
		variableFromScope({name: node.name, scope: context.sourceCode.getScope(node)}),
		Option.flatMap(variable => Array.head(variable.defs)),
		Option.map(definition => {
			if (definition.type === 'FunctionName') return 'function'
			const type = definition.name.typeAnnotation?.typeAnnotation
			if (type?.type === 'TSFunctionType') return 'function'
			if (type?.type === 'TSStringKeyword') return 'string'
			if (type?.type === 'TSArrayType') return 'array'
			if (type?.type === 'TSTypeLiteral') return 'object'
			if (
				definition.node.type === 'VariableDeclarator' &&
				definition.node.init !== null &&
				definition.node.init !== node
			) {
				return argumentKind(context, definition.node.init)
			}
			return 'unknown'
		}),
		Option.getOrElse(Function.constant('unknown'))
	)
}

// Predicate duals inspect an argument's kind, not a minimum arity: options occupy the same slot as a subject.
function predicateDataFirst(context: LintContext, callee: ESTree.MemberExpression, args: ESTree.Node[]) {
	const [first, second] = args
	if (first === undefined) return false
	const firstKind = argumentKind(context, first)
	const secondKind = Option.match(Option.fromUndefinedOr(second), {
		onNone: Function.constant('missing'),
		onSome: argument => argumentKind(context, argument)
	})
	const method = Option.getOrElse(memberName(callee), Function.constant(''))
	if (method === 'forEach') return secondKind === 'function' || (firstKind !== 'function' && secondKind === 'unknown')
	if (Array.contains(['zip', 'zipWith', 'raceFirst', 'race', 'merge'], method)) {
		return secondKind !== 'missing' && secondKind !== 'object'
	}
	if (
		Array.contains(
			['catchTag', 'catchReason', 'withSpan', 'withSpanScoped', 'setCookieUnsafe', 'expireCookieUnsafe'],
			method
		)
	) {
		return firstKind !== 'string' && firstKind !== 'array'
	}
	return !Array.contains(['function', 'object'], firstKind)
}

function dataFirst(context: LintContext, node: ESTree.Node): node is ESTree.CallExpression {
	if (node.type !== 'CallExpression') return false
	const callee = node.callee
	return (
		callee.type === 'MemberExpression' &&
		!node.optional &&
		!tagFirst(node.callee) &&
		Option.isNone(pipelineOf(context, node)) &&
		!(node.parent.type === 'CallExpression' && node.parent.callee === node) &&
		!Array.some(node.arguments, argument => argument.type === 'SpreadElement') &&
		Option.exists(dual(context, callee), fn => {
			const index = stringArgument(callee)
			if (index !== undefined) {
				const argument = node.arguments[index]
				return (
					node.arguments.length >= fn.length || (argument !== undefined && argumentKind(context, argument) === 'string')
				)
			}
			if (Number.isGreaterThan(fn.length, 0)) return node.arguments.length >= fn.length
			return predicateDataFirst(context, callee, node.arguments)
		})
	)
}

function immutable(context: LintContext, node: ESTree.Node) {
	if (Array.contains(['ThisExpression', 'Literal', 'ArrowFunctionExpression', 'FunctionExpression'], node.type)) {
		return true
	}
	if (node.type !== 'Identifier') return false
	return Option.exists(
		variableFromScope({name: node.name, scope: context.sourceCode.getScope(node)}),
		variable =>
			Array.every(variable.references, reference => !reference.isWrite() || reference.init) &&
			Array.some(
				variable.defs,
				definition =>
					Array.contains(['ImportBinding', 'Parameter', 'ClassName', 'FunctionName'], definition.type) ||
					(definition.node.type === 'VariableDeclarator' &&
						definition.node.parent.type === 'VariableDeclaration' &&
						definition.node.parent.kind === 'const')
			)
	)
}

export function effectModuleMember(context: LintContext, node: ESTree.Node) {
	return (
		node.type === 'MemberExpression' &&
		!node.computed &&
		node.object.type === 'Identifier' &&
		Record.has(MODULES, node.object.name) &&
		isImportBinding({
			context,
			importedName: node.object.name,
			node: node.object,
			source: moduleSource(node.object.name)
		})
	)
}

function stable(context: LintContext, node: ESTree.Node, allowPropertyReads = false): boolean {
	return pipe(
		Match.value(node),
		Match.when({type: Match.is('TSAsExpression', 'TSSatisfiesExpression', 'TSInstantiationExpression')}, value =>
			stable(context, value.expression, allowPropertyReads)
		),
		Match.when({type: 'TemplateLiteral'}, value =>
			Array.every(value.expressions, expression => stable(context, expression, allowPropertyReads))
		),
		Match.when(
			{type: Match.is('BinaryExpression', 'LogicalExpression')},
			value => stable(context, value.left, allowPropertyReads) && stable(context, value.right, allowPropertyReads)
		),
		Match.when(
			{type: 'UnaryExpression'},
			value => value.operator !== 'delete' && stable(context, value.argument, allowPropertyReads)
		),
		Match.when(
			{type: 'ConditionalExpression'},
			value =>
				stable(context, value.test, allowPropertyReads) &&
				stable(context, value.consequent, allowPropertyReads) &&
				stable(context, value.alternate, allowPropertyReads)
		),
		Match.when(
			{type: 'CallExpression'},
			value =>
				(stableConstructor(context, value) ||
					(Option.isSome(dual(context, value.callee)) && !dataFirst(context, value))) &&
				Array.every(value.arguments, arg => stable(context, arg, allowPropertyReads))
		),
		Match.when({type: 'ArrayExpression'}, value =>
			Array.every(value.elements, element => element === null || stable(context, element, allowPropertyReads))
		),
		Match.when({type: 'ObjectExpression'}, value =>
			Array.every(
				value.properties,
				property =>
					property.type === 'Property' && !property.computed && stable(context, property.value, allowPropertyReads)
			)
		),
		Match.when(
			{computed: false, type: 'MemberExpression'},
			value =>
				transaction(context, value) ||
				effectModuleMember(context, value) ||
				(allowPropertyReads && stable(context, value.object, allowPropertyReads))
		),
		Match.orElse(value => immutable(context, value))
	)
}

// A property read is a reportable operand, but its getter must not move across another operation in a fix.
function reportable(context: LintContext, node: ESTree.Node) {
	return stable(context, node, true)
}

// A direct call reads its callee before the subject and calls a member on its object, so only an immutable binding, an Effect module's export or a built step keeps the result.
function inertCallee(context: LintContext, node: ESTree.Node) {
	if (node.type === 'Identifier') return immutable(context, node)
	if (node.type === 'CallExpression') return stable(context, node)
	return effectModuleMember(context, node) || transaction(context, node)
}

function directArguments(callee: ESTree.Node, subjects: ESTree.Node[], args: ESTree.Node[]) {
	if (tagFirst(callee)) return [...args, ...subjects]
	return [...subjects, ...args]
}

function text(context: LintContext, node: ESTree.Node) {
	return context.sourceCode.getText(node)
}

function typeArguments(context: LintContext, node: ESTree.CallExpression) {
	if (Predicate.isNullish(node.typeArguments)) return ''
	return text(context, node.typeArguments)
}

function argumentsText(context: LintContext, args: ESTree.Node[]) {
	return pipe(
		args,
		Array.map(arg => text(context, arg)),
		Array.join(', ')
	)
}

function schemaOperation(
	context: LintContext,
	node: ESTree.Node,
	names: readonly string[]
): node is ESTree.MemberExpression {
	return (
		node.type === 'MemberExpression' &&
		importedMember({context, importedName: 'Schema', node}) &&
		Option.exists(memberName(node), name => Array.contains(names, name))
	)
}

function chain(
	context: LintContext,
	node: ESTree.Node
): Option.Option<{first: ESTree.Node; subject: ESTree.Node; steps: string[]}> {
	if (node.type !== 'CallExpression' || !dataFirst(context, node)) {
		return Option.some({first: node, steps: [], subject: node})
	}
	const [subject, ...args] = node.arguments
	if (subject === undefined || !Array.every(args, arg => stable(context, arg))) return Option.none()
	return Option.map(chain(context, subject), inner => ({
		first: Array.isArrayEmpty(inner.steps) ? node : inner.first,
		steps: [
			...inner.steps,
			Array.isArrayEmpty(args)
				? `${text(context, node.callee)}${typeArguments(context, node)}`
				: `${text(context, node.callee)}${typeArguments(context, node)}(${argumentsText(context, args)})`
		],
		subject: inner.subject
	}))
}

// Only a sole read in the first argument is forwarding; a closure that also uses its subject is real work.
function forwardedBody(context: LintContext, node: ESTree.Node) {
	if (node.type !== 'ArrowFunctionExpression' || node.async || node.params.length !== 1) return Option.none()
	const parameter = node.params[0]
	const body = node.body
	if (parameter?.type !== 'Identifier' || body.type !== 'CallExpression') {
		return Option.none()
	}
	const first = body.arguments[0]
	if (first?.type !== 'Identifier' || first.name !== parameter.name) return Option.none()
	return pipe(
		variableFromScope({name: parameter.name, scope: context.sourceCode.getScope(body)}),
		Option.filter(variable => Array.every(variable.references, reference => reference.identifier === first)),
		Option.map(() => body)
	)
}

function forwarding(context: LintContext, node: ESTree.Node) {
	return Option.filter(forwardedBody(context, node), body => dataFirst(context, body))
}

function plainForwarding(context: LintContext, node: ESTree.Node) {
	return Option.filter(forwardedBody(context, node), body => reportable(context, body.callee))
}

function forwardCall(context: LintContext, call: ESTree.CallExpression, subject: string) {
	return `${text(context, call.callee)}${typeArguments(context, call)}(${subject}, ${argumentsText(context, Array.drop(call.arguments, 1))})`
}

// An Effect, Stream, Layer, Schedule or Sink subject pipes through its method, plain data through pipe.
type Subject = {plain: string; receiver: string}

function subjectOf(context: LintContext, node: ESTree.Node) {
	return {plain: text(context, node), receiver: receiverText(context, node)}
}

function methodPipeline(context: LintContext, steps: ESTree.Node[]) {
	return Option.exists(Array.head(steps), first =>
		pipeableSubject(
			context,
			Option.getOrElse(forwardedBody(context, first), () => first)
		)
	)
}

function pipelineText(context: LintContext, subject: Subject, steps: ESTree.Node[], texts: string[]) {
	if (Array.isArrayEmpty(texts)) return subject.plain
	if (methodPipeline(context, steps)) return `${subject.receiver}.pipe(${Array.join(texts, ', ')})`
	return `pipe(${subject.plain}, ${Array.join(texts, ', ')})`
}

function stepsText(context: LintContext, steps: ESTree.Node[]) {
	return Array.map(steps, step => text(context, step))
}

// A forwarding arrow whose whole body pipes its parameter onward.
function forwardedPipeline(context: LintContext, node: ESTree.Node) {
	if (node.type !== 'ArrowFunctionExpression' || node.async || node.params.length !== 1) return Option.none()
	const parameter = node.params[0]
	if (parameter?.type !== 'Identifier') return Option.none()
	return pipe(
		pipeline(context, node.body),
		Option.filter(inner => inner.subject.type === 'Identifier' && inner.subject.name === parameter.name),
		Option.filter(inner =>
			Option.exists(
				variableFromScope({name: parameter.name, scope: context.sourceCode.getScope(node.body)}),
				variable => Array.every(variable.references, reference => reference.identifier === inner.subject)
			)
		)
	)
}

function unparenthesized(node: ESTree.Node) {
	if (node.type === 'ParenthesizedExpression') return unparenthesized(node.expression)
	return node
}

function normalizeForwarding(context: LintContext, node: ESTree.CallExpression) {
	const arrow = unparenthesized(node.callee)
	if (arrow.type !== 'ArrowFunctionExpression') return
	const subject = node.arguments[0]
	context.report({
		fix: fixer => {
			if (subject === undefined || subject.type === 'SpreadElement' || node.arguments.length !== 1) return []
			return pipe(
				plainForwarding(context, arrow),
				Option.filter(call => inertCallee(context, call.callee)),
				Option.match({
					onNone: () => [],
					onSome: call => [fixer.replaceText(node, forwardCall(context, call, text(context, subject)))]
				})
			)
		},
		message: 'Write this computation plainly instead of immediately applying an arrow.',
		node
	})
}

function normalizeCallee(context: LintContext, node: ESTree.CallExpression) {
	if (node.callee.type === 'ParenthesizedExpression' && node.callee.expression.type === 'CallExpression') {
		const call = node.callee.expression
		if (
			Option.isSome(dual(context, call.callee)) ||
			(call.callee.type === 'MemberExpression' &&
				call.callee.object.type === 'Identifier' &&
				call.callee.object.name === 'Schema')
		) {
			const callee = node.callee
			context.report({
				fix: fixer => fixer.replaceText(callee, text(context, call)),
				message: 'Use the plain call form so its subject and type stay visible.',
				node
			})
		}
	}
}

function normalizeCurriedSchema(context: LintContext, node: ESTree.CallExpression) {
	if (
		node.callee.type === 'CallExpression' &&
		schemaOperation(context, node.callee.callee, ['withDecodingDefaultKey', 'withDecodingDefaultTypeKey']) &&
		node.arguments.length === 1 &&
		node.arguments[0] !== undefined &&
		node.arguments[0].type !== 'SpreadElement'
	) {
		const subject = node.arguments[0]
		const curried = node.callee
		context.report({
			fix: fixer =>
				pipe(
					effectImport({context, fixer, name: 'pipe', node}),
					Option.map(imports => [
						...imports,
						fixer.replaceText(node, `pipe(${text(context, subject)}, ${text(context, curried)})`)
					]),
					Option.getOrElse(() => [])
				),
			message: 'Keep a curried-only schema operation as a pipeline step.',
			node
		})
	}
}

function normalizeSchemaMethod(context: LintContext, node: ESTree.CallExpression) {
	if (
		node.callee.type === 'CallExpression' &&
		schemaOperation(context, node.callee.callee, ['check', 'annotate']) &&
		node.arguments.length === 1
	) {
		const subject = node.arguments[0]
		const curried = node.callee
		const method = node.callee.callee.property
		if (subject === undefined || subject.type === 'SpreadElement') return
		context.report({
			fix: fixer =>
				fixer.replaceText(
					node,
					`(${text(context, subject)}).${text(context, method)}(${argumentsText(context, curried.arguments)})`
				),
			message: 'Refine and annotate a schema through its methods so the subject determines its type.',
			node
		})
	}
}

function normalizeBoundary(context: LintContext, piped: Pipeline) {
	const boundary = Option.getOrUndefined(
		Array.findFirst(piped.steps, (step, index) => Option.map(forwardedPipeline(context, step), body => ({body, index})))
	)
	if (boundary === undefined) return false
	const before = Array.take(piped.steps, boundary.index)
	const inner = boundary.body.steps
	const after = Array.drop(piped.steps, boundary.index + 1)
	if (!Array.every(after, argument => reportable(context, argument))) return false
	context.report({
		fix: fixer => {
			if (!Array.every(after, argument => stable(context, argument))) return []
			const subject = subjectOf(context, piped.subject)
			const steps = [...before, ...inner, ...after]
			if (Array.every(inner, argument => stable(context, argument))) {
				return fixer.replaceText(piped.node, pipelineText(context, subject, steps, stepsText(context, steps)))
			}
			const head = pipelineText(context, subject, before, stepsText(context, before))
			const rest = [...inner, ...after]
			return fixer.replaceText(
				piped.node,
				pipelineText(context, {plain: head, receiver: `(${head})`}, rest, stepsText(context, rest))
			)
		},
		message: 'Keep pipeline steps as operations, not an arrow that applies another pipeline.',
		node: piped.node
	})
	return true
}

function isPipeCall(context: LintContext, node: ESTree.Node) {
	return Option.isSome(pipeline(context, node))
}

function singleStepReplacement(context: LintContext, piped: Pipeline) {
	const subject = piped.subject
	const step = piped.steps[0]
	if (piped.steps.length !== 1 || step === undefined || isPipeCall(context, subject)) {
		return Option.none<string>()
	}
	const plain = plainForwarding(context, step)
	if (Option.isSome(plain)) {
		return pipe(
			plain,
			Option.filter(call => !isPipeCall(context, call) && inertCallee(context, call.callee)),
			Option.map(call => forwardCall(context, call, text(context, subject)))
		)
	}
	if (step.type === 'ArrowFunctionExpression') return Option.none<string>()
	if (step.type === 'CallExpression') {
		if (schemaOperation(context, step.callee, ['check', 'annotate'])) {
			return Option.some(
				`(${text(context, subject)}).${text(context, step.callee.property)}(${argumentsText(context, step.arguments)})`
			)
		}
		if (
			Option.isNone(dual(context, step.callee)) ||
			Array.some(step.arguments, arg => arg.type === 'SpreadElement') ||
			(tagFirst(step.callee) &&
				!stable(context, subject) &&
				!Array.every(step.arguments, argument => stable(context, argument)))
		) {
			return Option.none<string>()
		}
		return Option.some(
			`${text(context, step.callee)}${typeArguments(context, step)}(${argumentsText(context, directArguments(step.callee, [subject], step.arguments))})`
		)
	}
	if (!inertCallee(context, step)) return Option.none<string>()
	return Option.some(`${text(context, step)}(${text(context, subject)})`)
}

function singleStepFixes(context: LintContext, piped: Pipeline, fixer: Fixer) {
	const node = piped.node
	return Option.match(singleStepReplacement(context, piped), {
		onNone: () => [],
		onSome: replacement => {
			if (piped.method) return [fixer.replaceText(node, replacement)]
			return Option.match(
				variableFromScope({name: context.sourceCode.getText(node.callee), scope: context.sourceCode.getScope(node)}),
				{
					onNone: () => [],
					onSome: variable => {
						const plans = Array.getSomes(
							Array.map(variable.references, reference => {
								if (
									reference.identifier.parent.type !== 'CallExpression' ||
									reference.identifier.parent.callee !== reference.identifier
								) {
									return Option.none()
								}
								const call = reference.identifier.parent
								return pipe(
									pipeline(context, call),
									Option.flatMap(applied => singleStepReplacement(context, applied)),
									Option.map(value => ({node: call, value}))
								)
							})
						)
						// Only remove the binding when all its reads disappear atomically; nested rewrites must settle first.
						if (
							plans.length !== variable.references.length ||
							Array.some(plans, plan =>
								Array.some(
									plans,
									other =>
										other.node !== plan.node &&
										other.node.range[0] >= plan.node.range[0] &&
										other.node.range[1] <= plan.node.range[1]
								)
							)
						) {
							return [fixer.replaceText(node, replacement)]
						}
						if (plans[0]?.node !== node) return []
						const specifier = variable.defs[0]?.node
						if (specifier?.type !== 'ImportSpecifier') return []
						return [
							...Array.map(plans, plan => fixer.replaceText(plan.node, plan.value)),
							removeSpecifier({context, fixer, specifier})
						]
					}
				}
			)
		}
	})
}

function normalizeSingleStep(context: LintContext, piped: Pipeline) {
	const step = piped.steps[0]
	// Another library's pipe method, such as a Node stream's, takes no Effect step; pipe-form reports it.
	if (piped.steps.length !== 1 || step === undefined || (piped.method && !effectModuleStep(context, step))) return
	// A pipeline that is another's subject merges into it, so its one step joins the others.
	if (Option.exists(enclosingPipeline(context, piped.node), outer => outer.subject === piped.node)) return
	const unfixed = Option.isSome(singleStepReplacement(context, piped))
		? ''
		: ' A direct call reads the step before its subject and calls it on its object; check neither changes the result.'
	if (Option.isSome(plainForwarding(context, step))) {
		context.report({
			fix: fixer => singleStepFixes(context, piped, fixer),
			message: `Call the operation directly instead of forwarding a pipeline subject.${unfixed}`,
			node: piped.node
		})
		return
	}
	// A real closure has no equivalent plain call; never manufacture an immediately-applied arrow.
	if (step.type === 'ArrowFunctionExpression') return
	if (
		step.type === 'CallExpression' &&
		!Option.isSome(dual(context, step.callee)) &&
		!schemaOperation(context, step.callee, ['check', 'annotate'])
	) {
		return
	}
	context.report({
		fix: fixer => singleStepFixes(context, piped, fixer),
		message: `One step is a plain call; reserve pipe for two or more steps.${unfixed}`,
		node: piped.node
	})
}

function normalizePipe(context: LintContext, node: ESTree.CallExpression) {
	const piped = Option.getOrUndefined(pipeline(context, node))
	if (piped === undefined || normalizeBoundary(context, piped)) return
	const inner = Option.getOrUndefined(pipeline(context, piped.subject))
	if (inner !== undefined) {
		const steps = piped.steps
		// Flattening otherwise evaluates a step's arguments before the inner pipe has run.
		if (!Array.every(steps, step => reportable(context, step))) return
		context.report({
			fix: fixer => {
				if (!Array.every(steps, step => stable(context, step))) return []
				const merged = [...inner.steps, ...steps]
				return fixer.replaceText(
					node,
					pipelineText(context, subjectOf(context, inner.subject), merged, stepsText(context, merged))
				)
			},
			message: 'Keep consecutive steps in one pipeline.',
			node
		})
		return
	}
	const steps = piped.steps
	if (steps.length === 1) {
		normalizeSingleStep(context, piped)
		return
	}
	const forwarded = Array.map(steps, step => plainForwarding(context, step))
	if (Array.some(forwarded, Option.isSome)) {
		context.report({
			fix: fixer => {
				if (
					!Array.every(
						forwarded,
						call => !Option.exists(call, operation => Option.isNone(dual(context, operation.callee)))
					)
				) {
					return []
				}
				const safe = Array.every(forwarded, call =>
					Option.match(call, {
						onNone: Function.constTrue,
						onSome: operation =>
							pipe(
								operation.arguments,
								Array.drop(1),
								Array.every(arg => stable(context, arg))
							)
					})
				)
				if (safe) {
					return Array.flatMap(steps, (step, index) =>
						Option.toArray(
							Option.map(forwarded[index] ?? Option.none(), call =>
								fixer.replaceText(
									step,
									`${text(context, call.callee)}${typeArguments(context, call)}(${argumentsText(context, Array.drop(call.arguments, 1))})`
								)
							)
						)
					)
				}
				// Restore direct calls at unstable steps. Earlier closures remain ordinary pipeline steps, never applied arrows.
				if (!Array.every(steps, step => Option.isSome(forwarding(context, step)) || stable(context, step))) return []
				const direct = Array.reduce(
					steps,
					{steps: Array.empty<ESTree.Node>(), subject: subjectOf(context, piped.subject)},
					(current, step) =>
						Option.match(forwarding(context, step), {
							onNone: () => ({...current, steps: [...current.steps, step]}),
							onSome: call => {
								const applied = forwardCall(
									context,
									call,
									pipelineText(context, current.subject, current.steps, stepsText(context, current.steps))
								)
								return {steps: [], subject: {plain: applied, receiver: applied}}
							}
						})
				)
				return fixer.replaceText(
					node,
					pipelineText(context, direct.subject, direct.steps, stepsText(context, direct.steps))
				)
			},
			message: 'Use the curried operation as a pipeline step, not a forwarding arrow.',
			node
		})
	}
}

function normalizeCurriedDual(context: LintContext, node: ESTree.CallExpression) {
	if (
		node.callee.type === 'CallExpression' &&
		Option.isSome(dual(context, node.callee.callee)) &&
		node.arguments.length === 1
	) {
		const curried = node.callee
		context.report({
			fix: fixer => {
				if (
					(!stable(context, node.arguments[0] ?? node) &&
						!Array.every(curried.arguments, arg => stable(context, arg))) ||
					node.arguments[0]?.type === 'SpreadElement'
				) {
					return []
				}
				return fixer.replaceText(
					node,
					`${text(context, curried.callee)}${typeArguments(context, curried)}(${argumentsText(context, directArguments(curried.callee, node.arguments, curried.arguments))})`
				)
			},
			message: 'Call a dual function data-first, never curried then applied.',
			node
		})
	}
}

function normalizeNestedSteps(context: LintContext, node: ESTree.CallExpression) {
	if (!dataFirst(context, node) || !dataFirst(context, node.arguments[0] ?? node)) return
	const nested = Option.getOrUndefined(chain(context, node))
	context.report({
		fix: fixer => {
			if (nested === undefined) return []
			const subject = subjectOf(context, nested.subject)
			if (pipeableSubject(context, nested.first)) {
				return [fixer.replaceText(node, `${subject.receiver}.pipe(${Array.join(nested.steps, ', ')})`)]
			}
			return pipe(
				effectImport({context, fixer, name: 'pipe', node}),
				Option.map(imports => [
					...imports,
					fixer.replaceText(node, `pipe(${subject.plain}, ${Array.join(nested.steps, ', ')})`)
				]),
				Option.getOrElse(() => [])
			)
		},
		message: 'Two or more steps on a subject are one pipeline.',
		node
	})
}

function namedGeneratorBoundary(node: ESTree.Function | ESTree.ArrowFunctionExpression) {
	return (
		node.async ||
		node.generator ||
		node.returnType !== null ||
		node.parent.type === 'VariableDeclarator' ||
		node.parent.type === 'PropertyDefinition' ||
		node.type === 'FunctionDeclaration' ||
		(node.type === 'FunctionExpression' && node.id !== null)
	)
}

function effectProperty(context: LintContext, returned: ESTree.CallExpression) {
	return (
		Option.exists(pipeline(context, returned), piped =>
			Array.some(
				[piped.subject, ...piped.steps],
				argument =>
					importedMember({context, importedName: 'Effect', node: argument}) ||
					(argument.type === 'CallExpression' &&
						argument.callee.type !== 'Super' &&
						importedMember({context, importedName: 'Effect', node: argument.callee}))
			)
		) || importedMember({context, importedName: 'Effect', node: returned.callee, propertyName: 'tryPromise'})
	)
}

function generatorBody(context: LintContext, returned: ESTree.CallExpression) {
	const generator = returned.arguments[0]
	if (
		generator?.type !== 'FunctionExpression' ||
		!generator.generator ||
		generator.async ||
		generator.id !== null ||
		generator.body === null ||
		Array.isArrayNonEmpty(generator.params) ||
		Option.isSome(String.match(context.sourceCode.getText(generator.body), /\b(?:arguments|this)\b/u))
	) {
		return Option.none<ESTree.FunctionBody>()
	}
	return Option.some(generator.body)
}

function normalizeGenerator(context: LintContext, node: ESTree.Function | ESTree.ArrowFunctionExpression) {
	if (namedGeneratorBoundary(node)) return
	const returned = returnedExpression(node)
	if (returned?.type !== 'CallExpression') return
	if (node.parent.type === 'Property') {
		if (Array.isArrayNonEmpty(node.params) && effectProperty(context, returned)) {
			context.report({
				message:
					'Define the Effect property with Effect.fnUntraced(function* (input) { return yield* work }), or Effect.fn("Service.method")(function* …) for a traced boundary.',
				node
			})
		}
		return
	}
	if (
		!importedMember({context, importedName: 'Effect', node: returned.callee, propertyName: 'gen'}) ||
		returned.arguments.length !== 1 ||
		!Array.every(
			node.params,
			parameter => parameter.type === 'Identifier' && Predicate.isNotNullish(parameter.typeAnnotation)
		)
	) {
		return
	}
	Option.match(generatorBody(context, returned), {
		onNone: Function.constVoid,
		onSome: body =>
			context.report({
				fix: fixer => {
					const parameters = pipe(
						node.params,
						Array.map(parameter => context.sourceCode.getText(parameter)),
						Array.join(', ')
					)
					return fixer.replaceText(
						node,
						`Effect.fnUntraced(function* ${Option.match(Option.fromNullishOr(node.typeParameters), {onNone: Function.constant(''), onSome: type => context.sourceCode.getText(type)})}(${parameters}) ${context.sourceCode.getText(body)})`
					)
				},
				message:
					'Pass the generator to Effect.fnUntraced(function* (input) { … }); use Effect.fn("Service.method") for a traced boundary.',
				node
			})
	})
}

export const effectCallForm = defineRule({
	create: context => ({
		ArrowFunctionExpression: node => normalizeGenerator(context, node),
		CallExpression: node => {
			const value = node.arguments[0]
			if (
				node.arguments.length === 1 &&
				value !== undefined &&
				value.type !== 'SpreadElement' &&
				importedMember({context, importedName: 'Function', node: node.callee, propertyName: 'constant'}) &&
				importedMember({context, importedName: 'Effect', node: value, propertyName: 'void'})
			) {
				context.report({message: 'Write () => Effect.void for this fixed callback.', node})
			}
			normalizeForwarding(context, node)
			normalizeCallee(context, node)
			normalizeCurriedSchema(context, node)
			normalizeSchemaMethod(context, node)
			normalizePipe(context, node)
			normalizeCurriedDual(context, node)
			normalizeNestedSteps(context, node)
		},
		FunctionExpression: node => normalizeGenerator(context, node)
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Array, pipe} from 'effect'
export function pinnedTitles(notes: readonly {pinned: boolean; title: string}[]) { return pipe(notes, Array.filter(note => note.pinned), Array.map(note => note.title)) }`
					}
				],
				fixes: [
					{
						'sample.ts': `import {Array} from 'effect'
export function pinnedTitles(notes: readonly {pinned: boolean; title: string}[]) { return Array.map(Array.filter(notes, note => note.pinned), note => note.title) }`
					},
					{
						'sample.ts': `import {Array, pipe} from 'effect'
export function firstTwo(values: readonly number[]) { return pipe(values, Array.take(2)) }
export function lastTwo(values: readonly number[]) { return Array.takeRight(2)(values) }
export function shifted(values: readonly number[]) { return pipe(pipe(values, Array.drop(1)), Array.take(2)) }`
					},
					{
						'sample.ts': `import {Effect, Schema} from 'effect'
export type Count = typeof Count.Type
export const Count = Schema.withDecodingDefaultTypeKey<typeof Schema.Int>(Effect.succeed(30))(Schema.Int)
export type PositiveCount = typeof PositiveCount.Type
export const PositiveCount = Schema.check<typeof Schema.Finite>(Schema.isGreaterThan(0))(Schema.Finite)`
					},
					{
						'sample.ts': `import {Effect} from 'effect'
export const logged = Effect.flatMap(Effect.succeed('ready'), (state: string) => Effect.gen(function* () { yield* Effect.logDebug(state); return state }))
export function actions() { return {read: () => Effect.gen(function* () { yield* Effect.logDebug('read'); return 'ready' })} }`
					},
					{
						'sample.ts': `import {Array, pipe} from 'effect'
export function immediately(values: readonly number[]) { return ((entries: readonly number[]) => Array.take(entries, 2))(values) }
export function parenthesized(values: readonly number[]) { return (Array.take(2))(values) }
export function forwarded(values: readonly number[]) { return pipe(values, entries => Array.take(entries, 2)) }
export function closures(values: readonly number[]) { return pipe(values, entries => Array.drop(entries, 1), entries => Array.take(entries, 2)) }
export function nestedSteps(values: readonly number[]) { return pipe(values, entries => pipe(entries, Array.drop(1), Array.take(2)), Array.reverse) }`
					},
					{
						'sample.ts': `import {Schema, pipe} from 'effect'
export type Count = typeof Count.Type
export const Count = pipe(Schema.Finite, Schema.check(Schema.isGreaterThan(0)))
export type Title = typeof Title.Type
export const Title = Schema.annotate({description: 'Title'})(Schema.String)`
					},
					{
						'sample.ts': `import {pipe} from 'effect'
declare function count(values: readonly number[]): number
export function summary(values: readonly number[]) { return {count: pipe(values, count)} }`
					},
					{
						'sample.ts': `import {pipe, Array} from 'effect'
export function bounds(values: readonly number[]) { return {first: pipe(values, Array.head), last: pipe(values, Array.last)} }`
					}
				]
			}
		},
		fixable: 'code',
		type: 'problem'
	}
})
