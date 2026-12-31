import {Array, Predicate} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {called, globalOf, matches, propertyName, readsOf, textOf, variableOf, within} from '#lib/node.ts'
import {rule} from '#lib/rule.ts'

// What lets go of something: a scope, a kept entry, a key of a collection or a file.
const RELEASE = matches(/^Scope\.close$|^(?:Cache|LayerMap|RcMap|ScopedCache)\.invalidate$|\.remove$/u)

// Follow this binding only: a listener on another worker, even a namesake, cannot answer for it.
function receivers(context: Context, node: ESTree.NewExpression) {
	const owner = node.parent
	if (owner.type === 'VariableDeclarator') return readsOf(variableOf(context, owner.id))
	if (owner.type !== 'PropertyDefinition' || owner.parent.type !== 'ClassBody') return []
	return Array.filter(
		within(context, owner.parent),
		part =>
			part.type === 'MemberExpression' &&
			part.object.type === 'ThisExpression' &&
			propertyName(part) === propertyName(owner)
	)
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
		// Invalidating a session on a particular refusal is not cleanup owed after every exit.
		selector:
			'CallExpression[callee.object.name="Effect"][callee.property.name="tapError"] > :function.arguments:last-child:not(:has(IfStatement, ConditionalExpression))',
		when: (handler, context) => Array.some(within(context, handler), part => RELEASE(called(part)))
	}
])

export const workerErrors = rule([
	{
		message:
			"Listen for both 'error' and 'messageerror' where the worker is made: a script that fails to load or a message that cannot be read otherwise leaves its caller waiting forever.",
		selector: 'NewExpression',
		when: (node, context) => {
			if (node.type !== 'NewExpression' || globalOf(context, node.callee) !== 'Worker') return false
			const events = Array.flatMap(receivers(context, node), receiver => {
				if (receiver.parent?.type !== 'MemberExpression' || propertyName(receiver.parent) !== 'addEventListener') {
					return []
				}
				return receiver.parent.parent.type === 'CallExpression' &&
					Predicate.isNotUndefined(receiver.parent.parent.arguments[0])
					? eventsOf(context, receiver.parent.parent.arguments[0])
					: []
			})
			return Array.isArrayNonEmpty(Array.difference(['error', 'messageerror'], events))
		}
	}
])
