import {Array, Option, Predicate, String} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {
	ancestors,
	called,
	globalOf,
	isFunction,
	lastOf,
	matches,
	propertyName,
	textOf,
	variableOf,
	within
} from '#lib/node.ts'
import {rule} from '#lib/rule.ts'

// What lets go of something: a scope, a kept entry, a key of a collection or a file.
const RELEASE = matches(/^Scope\.close$|^(?:Cache|LayerMap|RcMap|ScopedCache)\.invalidate$|\.remove$/u)

// The name a new worker is reached by, `worker` or `this.worker`; empty when it is passed straight on.
function boundName(node: ESTree.Node) {
	if (node.parent?.type === 'VariableDeclarator') return textOf(node.parent.id)
	return node.parent?.type === 'PropertyDefinition' ? `this.${propertyName(node.parent)}` : ''
}

// The events a listener is added for: the one written out, or each of the list a `for` loop names it from.
function eventsOf(context: Context, name: ESTree.Node) {
	if (name.type !== 'Identifier') return [textOf(name)]
	const loop = variableOf(context, name)?.defs[0]?.node.parent?.parent
	return loop?.type === 'ForOfStatement' ? Array.map(within(context, loop.right), textOf) : []
}

export const cleanupOnExit = rule([
	{
		message:
			'Release with Effect.onError, or with Effect.onExit when success releases too: tapError skips an interrupt and a defect, so what it would let go of stays held.',
		selector: 'CallExpression[callee.object.name="Effect"][callee.property.name=/^tapError(?:Tag)?$/]',
		when: (node, context) =>
			node.type === 'CallExpression' &&
			Array.some(node.arguments, argument => Array.some(within(context, argument), part => RELEASE(called(part))))
	}
])

export const workerErrors = rule([
	{
		message:
			"Listen for both 'error' and 'messageerror' where the worker is made: a script that fails to load or a message that cannot be read otherwise leaves its caller waiting forever.",
		selector: 'NewExpression',
		when: (node, context) => {
			if (node.type !== 'NewExpression' || globalOf(context, node.callee) !== 'Worker') return false
			const around = ancestors(node)
			const scope = Option.getOrUndefined(Array.findFirst(around, isFunction)) ?? lastOf(around) ?? node
			const bound = boundName(node)
			const events = Array.flatMap(within(context, scope), part =>
				part.type === 'CallExpression' &&
				Predicate.isNotUndefined(part.arguments[0]) &&
				matches(/\.addEventListener$/u)(called(part)) &&
				(String.isEmpty(bound) || called(part) === `${bound}.addEventListener`)
					? eventsOf(context, part.arguments[0])
					: []
			)
			return Array.isArrayNonEmpty(Array.difference(['error', 'messageerror'], events))
		}
	}
])
