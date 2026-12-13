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
import type {Context as LintContext, ESTree} from 'vite-plus/lint/plugins'

import {matches, memberName, variableFromScope} from '#lib/ast.ts'
import {isImportBinding} from '#lib/imports.ts'

// Unlike Function.dual, these overloads dispatch on which argument is a string.
const STRING_SUBJECT = ['padEnd', 'padStart', 'slice', 'substring']

const STRING_SEARCH = ['endsWith', 'includes', 'indexOf', 'lastIndexOf', 'localeCompare', 'startsWith']

export const MODULES: Record.ReadonlyRecord<string, Record.ReadonlyRecord<string, unknown>> = {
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

export function stringArgument(node: ESTree.Node) {
	if (node.type !== 'MemberExpression' || node.object.type !== 'Identifier' || node.object.name !== 'String') {
		return undefined
	}
	const method = Option.getOrUndefined(memberName(node))
	if (Predicate.isUndefined(method)) return undefined
	if (Array.contains(STRING_SUBJECT, method)) return 0
	if (Array.contains(STRING_SEARCH, method)) return 1
	return undefined
}

export function moduleSource(name: string) {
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
export function tagFirst(node: ESTree.Node) {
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
export function transaction(context: LintContext, node: ESTree.Node) {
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

export function dual(context: LintContext, node: ESTree.Node) {
	if (node.type !== 'MemberExpression' || node.computed || node.object.type !== 'Identifier') return Option.none()
	const module = node.object.name
	if (!isImportBinding({context, importedName: module, node: node.object, source: moduleSource(module)})) {
		return Option.none()
	}
	return pipe(
		memberName(node),
		Option.flatMapNullishOr(name => MODULES[module]?.[name]),
		Option.filter(Predicate.isFunction),
		Option.filter(fn => {
			const cached = DUALS.get(fn)
			if (Predicate.isNotUndefined(cached)) return cached
			const result =
				fn === Effect.provideService ||
				fn === Effect.withSpan ||
				fn === Effect.withParentSpan ||
				fn === Effect.withSpanScoped ||
				fn === Stream.withSpan ||
				fn === Layer.withSpan ||
				fn === Equal.equals ||
				tagFirst(node) ||
				Predicate.isNotUndefined(stringArgument(node)) ||
				matches(/return function \(self\)\s*\{\s*return body\(self,|return self => body\(self, \.\.\.args\)/u)(
					fn.toString()
				)
			DUALS.set(fn, result)
			return result
		})
	)
}
