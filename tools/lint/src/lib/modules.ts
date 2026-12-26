// oxlint-disable-next-line import/no-namespace -- The rules look an operation up by the name a file writes.
import * as effect from 'effect'
import {Array, Function, Number, Predicate, String, Struct} from 'effect'
import type {Record} from 'effect'

import {Command} from 'effect/cli'
// oxlint-disable-next-line import/no-namespace -- The rules look an operation up by the name a file writes.
import * as http from 'effect/http'
// oxlint-disable-next-line import/no-namespace -- The rules look an operation up by the name a file writes.
import * as reactivity from 'effect/reactivity'
// oxlint-disable-next-line import/no-namespace -- The rules look an operation up by the name a file writes.
import * as testing from 'effect/testing'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {among, isFunction, matches, nameOf, pipeline, resolve} from '#lib/node.ts'
import type {Slot} from '#lib/node.ts'

// Every module of Effect these rules read, as the installed version exports it. Those left out hold state their functions are given first, so a call of one starts no pipeline and depends on the calls before it.
const MODULES: Record.ReadonlyRecord<string, unknown> = {
	...Struct.omit(effect, ['Deferred', 'Metric', 'RcMap']),
	...http,
	...reactivity,
	...testing,
	Command
}
// The code of what Function.dual makes for two, three and more parameters, however a bundler rewrote it.
const DUALS = Array.map([2, 3, 4], arity => Function.dual(arity, Array.make).toString())
// Functions that take their data first or last without Function.dual.
const BY_HAND = matches(
	/^(?:Effect\.(?:provideService|with(?:ParentSpan|Span|SpanScoped))|Equal\.equals|Layer\.(?:effect|succeed|sync|withSpan)|Semaphore\.with(?:Permits?|PermitsIfAvailable)|Stream\.withSpan|String\.(?:endsWith|includes|indexOf|lastIndexOf|localeCompare|padEnd|padStart|slice|startsWith|substring))$/u
)
// These take a tag or a count before anything else, which starts no pipeline.
const NO_SUBJECT = matches(/^(?:Layer|Semaphore)\./u)

// What the installed module exports under a dotted name such as `Array.map`.
function exported(name: string) {
	const [module, member = '', ...rest] = String.split(name, '.')
	const found = MODULES[module]
	return Array.isArrayEmpty(rest) && Predicate.isObject(found) ? found[member] : undefined
}

export function isModule(name: string) {
	return Predicate.hasProperty(MODULES, String.replace(name, /\..*$/u, ''))
}

// Whether a function takes its data first or last: `Array.map(items, f)` and `Array.map(f)(items)`.
export function isDual(name: string) {
	const found = exported(name)
	return BY_HAND(name) || (Predicate.isFunction(found) && Array.contains(DUALS, found.toString()))
}

function takesSubject(context: Context, node: ESTree.CallExpression, arity: number) {
	// A function that counts its arguments says how many it needs.
	if (Number.isGreaterThan(arity, 0)) return node.arguments.length >= arity
	const [first, second] = Array.map(node.arguments, argument => resolve(context, argument))
	if (Predicate.isUndefined(first)) return false
	// The others tell their two forms apart by what they are given, not by how much.
	return (
		(Predicate.isNotUndefined(second) && isFunction(second)) ||
		!(isFunction(first) || matches(/^(?:ArrayExpression|Literal|ObjectExpression|TemplateLiteral)$/u)(first.type))
	)
}

// Whether a call passes its data first, `Array.map(items, f)`, rather than being the step that waits for it.
export function dataFirst(context: Context, node: Slot): node is ESTree.CallExpression {
	if (node?.type !== 'CallExpression') return false
	const name = nameOf(node.callee)
	const found = exported(name)
	if (
		node.callee.type !== 'MemberExpression' ||
		!Predicate.isFunction(found) ||
		!isDual(name) ||
		NO_SUBJECT(name) ||
		among(Array.drop(pipeline(node.parent), 1), node) ||
		(node.parent.type === 'CallExpression' && node.parent.callee === node)
	) {
		return false
	}
	return takesSubject(context, node, found.length)
}
