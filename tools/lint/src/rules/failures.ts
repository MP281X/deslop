import {Array, Predicate, pipe} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {
	called,
	childNodes,
	globalOf,
	matches,
	pipeline,
	propertyName,
	readsOf,
	resolve,
	returned,
	textOf,
	variableOf,
	within
} from '#lib/node.ts'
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

const CONDITIONAL = matches(/^Effect\.(?:when|unless|if)$|^Match\.|\.match(?:Effect)?$/u)

function returnsEarly(context: Context, part: ESTree.Node) {
	return part.type === 'IfStatement' && Array.some(within(context, part), branch => branch.type === 'ReturnStatement')
}

// Only releases on the unconditional path count. A branch in a sibling (for example a log message) changes nothing.
function releases(context: Context, node: ESTree.Node): boolean {
	if (RELEASE(called(node))) return true
	if (node.type === 'LogicalExpression') return releases(context, node.left)
	if (node.type === 'IfStatement' || node.type === 'ConditionalExpression' || node.type === 'SwitchStatement') {
		return false
	}
	if (node.type === 'BlockStatement') {
		return pipe(
			node.body,
			Array.takeWhile(part => !returnsEarly(context, part)),
			Array.some(part => releases(context, part))
		)
	}
	if (CONDITIONAL(called(node)) || Array.some(pipeline(node), step => CONDITIONAL(called(step)))) return false
	return Array.some(childNodes(context, node), child => releases(context, child))
}

export const cleanupOnExit = rule([
	{
		message:
			'Release with Effect.onError, or with Effect.onExit when success releases too: tapError skips an interrupt and a defect, so what it would let go of stays held.',
		// Invalidating a session on a particular refusal is not cleanup owed after every exit.
		selector: 'CallExpression[callee.object.name="Effect"][callee.property.name="tapError"] > .arguments:last-child',
		when: (handler, context) => {
			const action = resolve(context, handler)
			const body = resolve(context, returned(action) ?? action)
			return releases(
				context,
				body.type === 'CallExpression' ? (returned(resolve(context, body.callee)) ?? body) : body
			)
		}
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
